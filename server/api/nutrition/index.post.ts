import { createHash } from 'node:crypto'
import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../utils/repositories/nutritionRepository'
import { metabolicService } from '../../utils/services/metabolicService'
import { nutritionPlanService } from '../../utils/services/nutritionPlanService'
import { getUserNutritionSettings } from '../../utils/nutrition/settings'
import {
  getUserTimezone,
  isValidCalendarDate,
  parseDateTimeInTimezone,
  parseIsoDateOrTimestamp,
  toStoredDay
} from '../../utils/date'
import {
  recalculateNutritionTotals,
  recalculateTotalsAfterItemChange
} from '../../utils/nutrition/totals'
import { pickMealScheduledTime } from '../../utils/nutrition/meal-pattern'
import { assertPlausibleDay, assertPlausibleFood } from '../../utils/nutrition/limits'
import {
  appliedUploadEntry,
  appliedUploads,
  hasAppliedUpload,
  withAppliedUploads,
  withProviderSnapshot
} from '../../utils/nutrition/synced-day'

const foodItemSchema = z.object({
  id: z
    .string()
    .uuid()
    .transform((id) => id.toLowerCase())
    .optional()
    .catch(undefined),
  name: z.string().optional(),
  calories: z.number().optional(),
  carbs: z.number().optional(),
  protein: z.number().optional(),
  fat: z.number().optional(),
  fiber: z.number().optional(),
  sugar: z.number().optional(),
  logged_at: z.string(), // Required: Exact time of consumption (ISO string)
  meal: z.enum(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK', 'OTHER']).optional(),
  absorptionType: z.enum(['RAPID', 'FAST', 'BALANCED', 'DENSE', 'HYPER_LOAD']).optional(),
  quantity: z.string().optional()
})

const hashOf = (content: unknown) => createHash('sha256').update(JSON.stringify(content))

/** The same ID each time the same content is sent, shaped as a UUID. */
function contentId(content: unknown) {
  const hex = hashOf(content).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The same moment lies up to two calendar days apart in the outermost time zones. */
const MAX_DAY_SHIFT_MS = 2 * 24 * 60 * 60 * 1000

const nutritionUploadSchema = z.object({
  date: z.string(), // ISO date or YYYY-MM-DD
  // Not refused when unusable: apps may already send a field of this name
  requestId: z.string().trim().min(1).max(200).optional().catch(undefined),
  items: z.array(foodItemSchema).optional(),
  // Totals can still be provided as overrides
  calories: z.number().int().optional(),
  carbs: z.number().optional(),
  protein: z.number().optional(),
  fat: z.number().optional(),
  waterMl: z.number().int().optional(),
  rawJson: z.any().optional()
})

defineRouteMeta({
  openAPI: {
    tags: ['Nutrition'],
    summary: 'Upload nutrition data',
    description: 'Logs or updates nutrition data using a flat list of items with timestamps.',
    security: [{ bearerAuth: [] }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            $ref: '#/components/schemas/NutritionUpload'
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                data: { type: 'object' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid data' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    },
    $global: {
      components: {
        schemas: {
          FoodItem: {
            type: 'object',
            required: ['logged_at'],
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: {
                type: 'string',
                description: 'Optional item name. Defaults to "Unknown item".'
              },
              calories: { type: 'number' },
              carbs: { type: 'number' },
              protein: { type: 'number' },
              fat: { type: 'number' },
              fiber: { type: 'number' },
              sugar: { type: 'number' },
              logged_at: { type: 'string', format: 'date-time', description: 'ISO 8601 timestamp' },
              absorptionType: {
                type: 'string',
                enum: ['RAPID', 'FAST', 'BALANCED', 'DENSE', 'HYPER_LOAD'],
                default: 'BALANCED'
              },
              quantity: { type: 'string' }
            }
          },
          NutritionUpload: {
            type: 'object',
            required: ['date'],
            properties: {
              date: { type: 'string', format: 'date', description: 'YYYY-MM-DD or ISO string' },
              requestId: {
                type: 'string',
                description:
                  'Optional ID of this upload, up to 200 characters. Reuse it when sending the same upload again within 7 days after an error: it is then applied only once. Use a new ID for each correction.'
              },
              items: { type: 'array', items: { $ref: '#/components/schemas/FoodItem' } },
              calories: { type: 'integer', description: 'Optional override for daily total' },
              carbs: { type: 'number', description: 'Optional override for daily total' },
              protein: { type: 'number', description: 'Optional override for daily total' },
              fat: { type: 'number', description: 'Optional override for daily total' },
              waterMl: { type: 'integer' },
              rawJson: {
                type: 'object',
                description: 'Raw developer data for historical reference'
              }
            }
          }
        }
      }
    }
  }
})

export default defineEventHandler(async (event) => {
  // 1. Check authentication
  const user = await requireAuth(event, ['nutrition:write'])

  // 2. Validate request body
  const body = await readBody(event)
  const result = nutritionUploadSchema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid nutrition data',
      data: result.error.issues
    })
  }

  const { date, requestId, items = [], rawJson, ...totals } = result.data
  const userId = user.id
  for (const item of items) assertPlausibleFood(item)

  // 3. Setup date and timezone
  if (!parseIsoDateOrTimestamp(date)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid date' })
  }
  const timezone = await getUserTimezone(userId)
  // A date, or UTC midnight, names the day. Any other time counts for the athlete's local day.
  const targetDate = toStoredDay(parseDateTimeInTimezone(date, timezone)!, timezone)
  const settings = await getUserNutritionSettings(userId)

  // 4. Categorize items into DB buckets (breakfast, lunch, dinner, snacks)
  // We use the user's mealPattern to find the closest bucket for each item
  const mealGroups: any = { breakfast: [], lunch: [], dinner: [], snacks: [] }
  const pattern = (settings.mealPattern as Array<{ name: string; time: string }>) || []

  // Helper to map 24h time to minutes for comparison
  const timeToMinutes = (timeStr: string) => {
    const [h, m] = timeStr.split(':').map(Number)
    return (h || 0) * 60 + (m || 0)
  }

  // Define bucket boundaries based on user pattern.
  //
  // Resolved through pickMealScheduledTime rather than by matching the slot name literally: slot
  // names are free text the athlete writes in their own language, so a literal 'breakfast' lookup
  // fell back to a fixed 07:00 for anyone not using the English defaults, and their items were then
  // bucketed against times they never set. The shared helper tries the name, then known aliases,
  // then the slot's position in the pattern.
  const breakfastTime = timeToMinutes(pickMealScheduledTime('breakfast', pattern))
  const lunchTime = timeToMinutes(pickMealScheduledTime('lunch', pattern))
  const dinnerTime = timeToMinutes(pickMealScheduledTime('dinner', pattern))
  const snackTime = timeToMinutes(pickMealScheduledTime('snacks', pattern))

  // Source attribution
  const source = event.context.authType === 'oauth' ? `oauth:${event.context.oauthAppId}` : 'manual'

  // With its content, so that a correction under the same ID still counts.
  const contentKey =
    requestId && hashOf([source, requestId, items, totals]).digest('base64url').slice(0, 14)
  // The date as sent finds it on another day: the day it stands for changes with the time zone. On
  // the same day it doesn't count, because a retry can send its own time.
  const uploadKey = contentKey && `${contentKey}.${hashOf(date).digest('base64url').slice(0, 5)}`
  // Days stored before have a key with the day.
  const uploadKeys = contentKey
    ? [contentKey, contentId([source, requestId, targetDate, items, totals])]
    : []

  // Uploads of apps and of identified items add to the day. An item of one without an ID needs one
  // that a retry repeats; a count tells equal items of one upload apart. IDs only have to differ
  // within the athlete's day.
  const append = event.context.authType === 'oauth' || items.some((item) => item.id)
  const repeats = new Map<string, number>()
  const entries = items.map((item) => {
    if (item.id || !append) return item
    const content = JSON.stringify([targetDate, item])
    const repeat = repeats.get(content) ?? 0
    repeats.set(content, repeat + 1)
    return { ...item, id: contentId([content, repeat]) }
  })

  const clientIds = new Set<string>()
  for (const item of entries) {
    if (item.id && clientIds.has(item.id)) continue
    if (item.id) clientIds.add(item.id)
    const itemDate = new Date(item.logged_at)
    // Use formatUserTime to get HH and mm in user's timezone
    const localTimeStr = formatUserTime(itemDate, timezone, 'H:m')
    const [localH, localM] = localTimeStr.split(':').map(Number)
    const itemMinutes = (localH || 0) * 60 + (localM || 0)

    // Enrich item with source and ID
    const enrichedItem = {
      ...item,
      name: item.name?.trim() || 'Unknown item',
      id: item.id ?? crypto.randomUUID(),
      source,
      absorptionType: item.absorptionType || 'BALANCED'
    }

    // Assign to bucket based on explicit 'meal' field or proximity to user windows
    let bestBucket = 'snacks'
    if (item.meal) {
      const m = item.meal.toLowerCase()
      if (m === 'breakfast') bestBucket = 'breakfast'
      else if (m === 'lunch') bestBucket = 'lunch'
      else if (m === 'dinner') bestBucket = 'dinner'
      else if (m === 'snack' || m === 'other') bestBucket = 'snacks'
    } else {
      const diffs = [
        { key: 'breakfast', diff: Math.abs(itemMinutes - breakfastTime) },
        { key: 'lunch', diff: Math.abs(itemMinutes - lunchTime) },
        { key: 'dinner', diff: Math.abs(itemMinutes - dinnerTime) },
        { key: 'snacks', diff: Math.abs(itemMinutes - snackTime) }
      ]
      bestBucket = diffs.sort((a, b) => a.diff - b.diff)[0]!.key
    }

    mealGroups[bestBucket].push(enrichedItem)
  }

  // Safe to repeat: a retry does it again, in case the first request stopped after saving
  const refreshPlan = async (day = targetDate) => {
    try {
      await metabolicService.calculateFuelingPlanForDate(userId, day, {
        persist: true
      })
      await nutritionPlanService.reconcileLoggedMealsForDate(userId, day, timezone)
    } catch (err) {
      console.error('[NutritionUpload] Failed to trigger plan regeneration:', err)
    }
  }

  if (uploadKey && !isValidCalendarDate(date)) {
    // The first request can have counted for another day, in another time zone.
    const nearbyDays = await nutritionRepository.getForUser(userId, {
      startDate: new Date(targetDate.getTime() - MAX_DAY_SHIFT_MS),
      endDate: new Date(targetDate.getTime() + MAX_DAY_SHIFT_MS)
    })
    const appliedTo = nearbyDays.find((day) => hasAppliedUpload(day.rawJson, [uploadKey]))
    if (appliedTo) {
      await refreshPlan(appliedTo.date)
      return { success: true, data: appliedTo }
    }
  }

  // IDs and buckets are fixed above; each retry merges against a fresh committed day.
  let record
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await nutritionRepository.getByDate(userId, targetDate)
    const applied = appliedUploads(existing?.rawJson)
    if (existing && hasAppliedUpload(existing.rawJson, uploadKeys)) {
      await refreshPlan()
      return { success: true, data: existing }
    }

    const storedIds = new Set<string>()
    let replay = false
    if (existing && clientIds.size) {
      for (const meal of [existing.breakfast, existing.lunch, existing.dinner, existing.snacks]) {
        if (Array.isArray(meal))
          for (const entry of meal) {
            if (entry && typeof entry === 'object' && 'id' in entry && typeof entry.id === 'string')
              storedIds.add(entry.id)
          }
      }
      replay = entries.every((item) => item.id && storedIds.has(item.id))
      if (replay && rawJson === undefined && Object.keys(totals).length === 0) {
        await refreshPlan()
        return { success: true, data: existing }
      }
    }
    // Identified items are incremental logs. Unidentified session/API-key uploads
    // retain the replace-by-source behavior for the meals they supply.
    const mergeMeal = (mealKey: 'breakfast' | 'lunch' | 'dinner' | 'snacks') => {
      const existingItems = ((existing as any)?.[mealKey] as any[]) || []
      const incoming = (mealGroups[mealKey] as any[]).filter((item) => !storedIds.has(item.id))
      if (incoming.length === 0) {
        return existingItems
      }
      if (append) {
        return [...existingItems, ...incoming]
      }
      const kept = existingItems.filter((item) => item?.source !== source)
      return [...kept, ...incoming]
    }

    const finalMeals: any = {
      breakfast: mergeMeal('breakfast'),
      lunch: mergeMeal('lunch'),
      dinner: mergeMeal('dinner'),
      snacks: mergeMeal('snacks')
    }

    const finalData: any = {
      ...finalMeals,
      rawJson: withAppliedUploads(
        withProviderSnapshot(rawJson, existing?.rawJson),
        uploadKey ? [...applied, appliedUploadEntry(uploadKey)] : applied
      )
    }

    // Appended items add to the stored totals, which can hold more than the items (a sync of
    // daily totals). A replacing upload counts the items of the merged day.
    const mergedTotals: Record<string, any> = append
      ? recalculateTotalsAfterItemChange(existing || {}, finalMeals)
      : recalculateNutritionTotals(finalData)
    mergedTotals.calories = Math.round(mergedTotals.calories)

    // Without new items the food of the day stays as it is, and so do its stored totals, which can
    // hold more than the items.
    const baseTotals: Record<string, any> =
      (items.length === 0 || replay) && existing ? existing : mergedTotals

    // Explicit values override the totals of the merged day.
    for (const key of ['calories', 'carbs', 'protein', 'fat', 'waterMl'] as const) {
      finalData[key] = totals[key] ?? baseTotals[key]
    }
    finalData.fiber = baseTotals.fiber
    finalData.sugar = baseTotals.sugar
    assertPlausibleDay(finalData, existing)

    const saved = await nutritionRepository.saveWithVersionCheck(
      userId,
      targetDate,
      existing,
      finalData,
      source
    )
    if (saved !== CONCURRENT_UPDATE_CONFLICT) {
      record = saved
      break
    }
  }
  if (!record) {
    throw createError({
      statusCode: 409,
      message: 'This nutrition entry was updated elsewhere. Please retry the upload.'
    })
  }

  // 7. REACTIVE: Recalculate fueling plan
  await refreshPlan()

  return {
    success: true,
    data: record
  }
})

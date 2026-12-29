import { createHash } from 'node:crypto'
import { v5 as uuidv5 } from 'uuid'
import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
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
  dayTotals,
  isUnnamedUpload,
  recalculateTotalsAfterItemChange,
  reportedBeyondFoods,
  withDerivedCalories,
  withUploadedTotals
} from '../../utils/nutrition/totals'
import { pickMealScheduledTime } from '../../utils/nutrition/meal-pattern'
import { assertPlausibleDay, assertPlausibleFood } from '../../utils/nutrition/limits'
import {
  applyUploadCorrection,
  changedFromStored,
  hasUnnamedUploads,
  uploadBaseline,
  withUploadsOf
} from '../../utils/nutrition/items'
import {
  appliedUploadEntry,
  appliedUploads,
  deletedEntries,
  findAppliedUpload,
  withAppliedUploads,
  withProviderSnapshot,
  withStatedTotals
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

/** The same ID each time the same content is sent. */
const contentId = (content: unknown) => uuidv5(JSON.stringify(content), uuidv5.URL)

/** A time without an offset, which names the athlete's local time. */
const LOCAL_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/** The same moment lies up to two calendar days apart in the outermost time zones. */
const MAX_DAY_SHIFT_MS = 2 * 24 * 60 * 60 * 1000

const nutritionUploadSchema = z.object({
  date: z.string(), // ISO date or YYYY-MM-DD
  // Not refused when unusable: apps may already send a field of this name
  requestId: z.string().trim().min(1).max(200).optional().catch(undefined),
  items: z.array(foodItemSchema).optional(),
  // Totals can still be provided as overrides
  calories: z.number().int().nonnegative().optional(),
  carbs: z.number().nonnegative().optional(),
  protein: z.number().nonnegative().optional(),
  fat: z.number().nonnegative().optional(),
  waterMl: z.number().int().nonnegative().optional(),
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
                data: { type: 'object' },
                notUpdated: {
                  type: 'array',
                  items: { type: 'string' },
                  description:
                    'IDs of items that were not corrected because they were changed in Coach Watts'
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid data' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      409: {
        description:
          'Updated elsewhere at the same time (send it again), or none of the items can be corrected because they were changed in Coach Watts'
      }
    },
    $global: {
      components: {
        schemas: {
          FoodItem: {
            type: 'object',
            required: ['logged_at'],
            properties: {
              id: {
                type: 'string',
                format: 'uuid',
                description:
                  'Optional ID of the item. Sending it again unchanged adds nothing. Sending it again with changed values corrects the item that this app uploaded. An item that the athlete has deleted stays deleted.'
              },
              name: {
                type: 'string',
                description: 'Optional item name. Defaults to "Unknown item".'
              },
              calories: {
                type: 'number',
                description:
                  'Worked out from the carbs, protein and fat if left out. 0 means that the item holds none.'
              },
              carbs: { type: 'number' },
              protein: { type: 'number' },
              fat: { type: 'number' },
              fiber: { type: 'number' },
              sugar: { type: 'number' },
              logged_at: {
                type: 'string',
                format: 'date-time',
                description:
                  "ISO 8601 timestamp. Without an offset it is read as the athlete's local time."
              },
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
                  'Optional ID of this upload, up to 200 characters. Reuse it when sending the same upload again within 7 days after an error: it is then applied only once. Use a new ID for each correction. Items are corrected by their own `id`.'
              },
              items: { type: 'array', items: { $ref: '#/components/schemas/FoodItem' } },
              calories: {
                type: 'integer',
                description:
                  'Optional total. Sent with items, or for a day that has items of this app, it corrects these items only, and other food of the day is added. Sent without any, it is the least that the day counts.'
              },
              carbs: {
                type: 'number',
                description:
                  'Optional total. Sent with items, or for a day that has items of this app, it corrects these items only, and other food of the day is added. Sent without any, it is the least that the day counts.'
              },
              protein: {
                type: 'number',
                description:
                  'Optional total. Sent with items, or for a day that has items of this app, it corrects these items only, and other food of the day is added. Sent without any, it is the least that the day counts.'
              },
              fat: {
                type: 'number',
                description:
                  'Optional total. Sent with items, or for a day that has items of this app, it corrects these items only, and other food of the day is added. Sent without any, it is the least that the day counts.'
              },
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
  const isOAuth = event.context.authType === 'oauth'
  const { apiKeyId } = event.context
  const isApiKey = event.context.authType === 'api_key' && Boolean(apiKeyId)
  // Uploads of API keys were stored under this name too, and request IDs are still noted without one
  const requestSource = isOAuth ? `oauth:${event.context.oauthAppId}` : 'manual'
  const source = isApiKey ? `api_key:${apiKeyId}` : requestSource

  // With its content, so that a correction under the same ID still counts, and the app that sent it.
  const app = isOAuth ? String(event.context.oauthAppId).slice(0, 8) : ''
  const contentKeyOf = (content: unknown[]) =>
    app + hashOf(content).digest('base64url').slice(0, 14)
  // The date as sent finds it on another day: the day it stands for changes with the time zone. On
  // the same day it doesn't count, because a retry can send its own time.
  const withDate = (key: string) => `${key}.${hashOf(date).digest('base64url').slice(0, 5)}`
  const formerContentKey = contentKeyOf([requestId, items, totals])
  const contentKey =
    requestId && (isApiKey ? contentKeyOf([source, requestId, items, totals]) : formerContentKey)
  const uploadKey = contentKey && withDate(contentKey)

  // Uploads of apps and of identified items add to the day. An item without an ID gets one that a
  // retry repeats; a count tells equal items of one upload apart. IDs only have to differ within
  // the athlete's day, where two apps can send the same food.
  const append = isOAuth || items.some((item) => item.id)
  const repeats = new Map<string, number>()
  /** The IDs that items had before they told the apps apart, by the ones of now. */
  const formerIds = new Map<string, string>()
  const entries = items.map((item) => {
    if (item.id) return { ...item, id: item.id }
    const content = JSON.stringify([targetDate, item])
    const repeat = repeats.get(content) ?? 0
    repeats.set(content, repeat + 1)
    const id = contentId([source, content, repeat])
    formerIds.set(id, contentId([content, repeat]))
    return { ...item, id }
  })
  // The key as v0.5.35 and v0.5.36 stored it: their uploads can still be sent again
  const releasedKey = (day: Date) =>
    requestId ? [contentId([requestSource, requestId, day, items, totals])] : []

  /**
   * Whether this key sent what is stored here without the name of its key. Nothing tells which key
   * did, but one that was not used since the day was first saved can't have.
   */
  const isOnlyKeyOf = async (day: { createdAt: Date }) =>
    !(await prisma.apiKey.count({
      where: { userId, id: { not: apiKeyId }, lastUsedAt: { gte: day.createdAt } }
    }))
  /** The note of this request on a day that holds it already. */
  const findRequest = async (day: any, sameDate: boolean) => {
    if (!requestId || !contentKey || !appliedUploads(day.rawJson).length) return null
    const keyOf = (key: string) => (sameDate ? withDate(key) : key)
    const note = findAppliedUpload(day.rawJson, [keyOf(contentKey)])
    if (note) return note
    const former = findAppliedUpload(day.rawJson, [
      keyOf(formerContentKey),
      ...releasedKey(day.date ?? targetDate)
    ])
    return former && (!isApiKey || (await isOnlyKeyOf(day))) ? former : null
  }

  const clientIds = new Set<string>()
  for (const [index, item] of entries.entries()) {
    if (clientIds.has(item.id)) continue
    clientIds.add(item.id)
    const loggedAt = LOCAL_TIMESTAMP.test(item.logged_at.trim())
      ? (parseDateTimeInTimezone(item.logged_at, timezone)?.toISOString() ?? item.logged_at)
      : item.logged_at
    const itemDate = new Date(loggedAt)
    // Use formatUserTime to get HH and mm in user's timezone
    const localTimeStr = formatUserTime(itemDate, timezone, 'H:m')
    const [localH, localM] = localTimeStr.split(':').map(Number)
    const itemMinutes = (localH || 0) * 60 + (localM || 0)

    // Enrich item with source and ID
    const { id: ownId, ...sent } = items[index]!
    const enrichedItem = {
      ...item,
      logged_at: loggedAt,
      // Tells a later correction under this ID from a repeat
      ...(ownId ? { uploadedAs: sent } : {}),
      // Keeps the food in the named meal, also when it was eaten around a session
      ...(item.meal && ['BREAKFAST', 'LUNCH', 'DINNER'].includes(item.meal)
        ? { mealChosen: true }
        : {}),
      name: item.name?.trim() || 'Unknown item',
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

    const entry = withDerivedCalories(enrichedItem)
    mealGroups[bestBucket].push(
      // An item without an ID of the app has no `uploadedAs` to say who worked out its energy
      !ownId && sent.calories == null && entry.calories != null
        ? { ...entry, caloriesFromMacros: true }
        : entry
    )
  }

  // Safe to repeat: a retry does it again, in case the first request stopped after saving
  const refreshPlan = async (day = targetDate) => {
    try {
      await metabolicService.calculateFuelingPlanForDate(userId, day, {
        persist: true
      })
      await nutritionPlanService.reconcileLoggedMealsForDate(userId, day, timezone)
      await metabolicService.recloseDays(userId, [day])
    } catch (err) {
      console.error('[NutritionUpload] Failed to trigger plan regeneration:', err)
    }
  }

  // Items that the app has changed and that stay as they are, as it can't be told what an edit made
  // here would lose
  const notUpdatedIn = (day: any) => {
    const stored = [day?.breakfast, day?.lunch, day?.dinner, day?.snacks].flatMap((meal) =>
      Array.isArray(meal) ? meal : []
    )
    return Object.values(mealGroups as Record<string, any[]>)
      .flat()
      .filter((item) => {
        const held = item.uploadedAs && stored.find((entry) => entry?.id === item.id)
        return (
          held &&
          held.source === item.source &&
          !uploadBaseline(held) &&
          changedFromStored(held, item).length > 0
        )
      })
      .map((item) => item.id as string)
  }
  const assertSomethingApplies = (notUpdated: string[]) => {
    const isAll = notUpdated.length > 0 && notUpdated.length === clientIds.size
    if (!isAll || rawJson !== undefined || Object.keys(totals).length > 0) return
    throw createError({
      statusCode: 409,
      message:
        'Not updated: this food was changed in Coach Watts after it was uploaded. Edit it there.',
      data: { notUpdated }
    })
  }
  const answer = (data: any, notUpdated: string[] = []) => ({
    success: true,
    data,
    ...(notUpdated.length ? { notUpdated } : {})
  })
  /** The answer to a request that the day already holds. */
  const repeatedAnswer = async (day: any, note: { isPartial: boolean }) => {
    const notUpdated = note.isPartial ? notUpdatedIn(day) : []
    assertSomethingApplies(notUpdated)
    await refreshPlan(day.date)
    return answer(day, notUpdated)
  }

  if (uploadKey && !isValidCalendarDate(date)) {
    // The first request can have counted for another day, in another time zone.
    const nearbyDays = await nutritionRepository.getForUser(userId, {
      startDate: new Date(targetDate.getTime() - MAX_DAY_SHIFT_MS),
      endDate: new Date(targetDate.getTime() + MAX_DAY_SHIFT_MS)
    })
    for (const day of nearbyDays) {
      const note = await findRequest(day, true)
      if (note) return repeatedAnswer(day, note)
    }
  }

  // IDs and buckets are fixed above; each retry merges against a fresh committed day.
  let record
  let notUpdated: string[] = []
  for (let attempt = 0; attempt < 3; attempt++) {
    const stored = await nutritionRepository.getByDate(userId, targetDate)
    const note = stored && (await findRequest(stored, false))
    const sentItems = Object.values(mealGroups as Record<string, any[]>).flat()
    const existing =
      stored && isApiKey && hasUnnamedUploads(stored)
        ? withUploadsOf(stored, source, {
            isOnlyKey: await isOnlyKeyOf(stored),
            sent: sentItems.flatMap((item) => [
              item,
              ...(formerIds.has(item.id) ? [{ ...item, id: formerIds.get(item.id) }] : [])
            ])
          })
        : stored
    const applied = appliedUploads(existing?.rawJson)
    if (note) return repeatedAnswer(existing, note)
    notUpdated = notUpdatedIn(existing)
    assertSomethingApplies(notUpdated)
    const noted = uploadKey
      ? [...applied, appliedUploadEntry(notUpdated.length ? `${uploadKey}.p` : uploadKey)]
      : applied

    const storedItems = [
      existing?.breakfast,
      existing?.lunch,
      existing?.dinner,
      existing?.snacks
    ].flatMap((meal) => (Array.isArray(meal) ? (meal as any[]) : []))
    const storedIds = new Set<string>(storedItems.map((item) => item?.id))
    const deletedIds = new Set(deletedEntries(existing?.rawJson))
    // What this app sent before keeps the ID it was stored with
    const idOf = (item: any): string => {
      const former = formerIds.get(item.id)
      const isHeld =
        former &&
        (deletedIds.has(former) ||
          storedItems.some((entry) => entry?.id === former && entry.source === source))
      return isHeld ? former : item.id
    }
    const groups = Object.fromEntries(
      Object.entries(mealGroups as Record<string, any[]>).map(([meal, group]) => [
        meal,
        group.map((item) => ({ ...item, id: idOf(item) }))
      ])
    )
    const sentIds = new Set(Object.values(groups).flatMap((group) => group.map((item) => item.id)))
    // Food that the athlete deleted since stays so when its upload comes again
    const resent = Object.values(groups)
      .flat()
      .filter((item) => deletedIds.has(item.id) && !storedIds.has(item.id))
    // Food that the athlete logged by hand has the source of an upload without an app
    const isReplaced = (item: any) =>
      !append &&
      !sentIds.has(item?.id) &&
      (source === 'manual' ? isUnnamedUpload(item) : item?.source === source)

    const corrections: Array<{ from: string; to: string; item: any }> = []
    let replay = false
    if (existing && sentIds.size) {
      for (const [to, incoming] of Object.entries(groups)) {
        for (const item of incoming) {
          for (const from of Object.keys(groups)) {
            const stored = ((existing as any)[from] as any[] | null)?.find((i) => i?.id === item.id)
            const corrected = stored && applyUploadCorrection(stored, item)
            if (!corrected) continue
            assertPlausibleFood(corrected, stored)
            // It changes meal only when the app names another one than before
            const moved = item.meal && item.meal !== uploadBaseline(stored)!.meal
            if (moved) corrected.mealChosen = item.mealChosen
            corrections.push({ from, to: moved ? to : from, item: corrected })
            break
          }
        }
      }
      replay =
        !corrections.length &&
        [...sentIds].every((id) => storedIds.has(id) || deletedIds.has(id)) &&
        !Object.keys(groups).some(
          (meal) => groups[meal]!.length && ((existing as any)[meal] as any[])?.some(isReplaced)
        )
      if (replay && rawJson === undefined && Object.keys(totals).length === 0) {
        // Also a request that changes nothing is noted: sent late again, it must not undo a
        // correction made after it
        const saved = uploadKey
          ? await nutritionRepository.saveWithVersionCheck(
              userId,
              targetDate,
              existing,
              { rawJson: withAppliedUploads(existing.rawJson, noted) as any },
              existing.sourcePrecedence
            )
          : existing
        if (saved === CONCURRENT_UPDATE_CONFLICT) continue
        await refreshPlan()
        return answer(saved, notUpdated)
      }
    }
    // Identified items are incremental logs. Unidentified session/API-key uploads
    // retain the replace-by-source behavior for the meals they supply.
    const inPlaceOf = new Map<string, string>()
    const mergeMeal = (mealKey: 'breakfast' | 'lunch' | 'dinner' | 'snacks') => {
      const existingItems = ((existing as any)?.[mealKey] as any[]) || []
      if (!groups[mealKey]!.length) return existingItems
      const incoming = groups[mealKey]!.filter(
        (item) => !storedIds.has(item.id) && !deletedIds.has(item.id)
      )
      const replaced = existingItems.filter(isReplaced)
      for (const item of incoming) {
        const index = replaced.findIndex((former) => former?.name === item.name)
        if (index >= 0) inPlaceOf.set(item.id, replaced.splice(index, 1)[0].id)
      }
      return [...existingItems.filter((item) => !isReplaced(item)), ...incoming]
    }

    const finalMeals: any = {
      breakfast: mergeMeal('breakfast'),
      lunch: mergeMeal('lunch'),
      dinner: mergeMeal('dinner'),
      snacks: mergeMeal('snacks')
    }

    for (const { from, to, item } of corrections) {
      if (from === to) {
        finalMeals[from] = finalMeals[from].map((i: any) => (i?.id === item.id ? item : i))
      } else {
        finalMeals[from] = finalMeals[from].filter((i: any) => i?.id !== item.id)
        finalMeals[to] = [...finalMeals[to], item]
      }
    }

    const stated = withUploadedTotals(existing, finalMeals, totals, source, { resent, inPlaceOf })
    const finalData: any = {
      ...finalMeals,
      rawJson: withStatedTotals(
        withAppliedUploads(withProviderSnapshot(rawJson, existing?.rawJson), noted),
        stated
      )
    }
    const statedTotals = dayTotals(finalData, stated)

    // Appended items add to the stored totals, which can hold more than the items (a sync of
    // daily totals). A replacing upload counts the items of the merged day, and what the food
    // provider of the day reports beyond its own.
    const mergedTotals: Record<string, any> = append
      ? recalculateTotalsAfterItemChange(existing || {}, finalMeals)
      : { ...statedTotals }
    if (!append) {
      for (const [key, beyond] of Object.entries(reportedBeyondFoods(existing))) {
        mergedTotals[key] += beyond
      }
    }

    // Without new items the food of the day stays as it is, and so do its stored totals, which can
    // hold more than the items.
    const baseTotals: Record<string, any> =
      (items.length === 0 || replay) && existing ? existing : mergedTotals

    for (const key of ['calories', 'carbs', 'protein', 'fat', 'waterMl'] as const) {
      finalData[key] = totals[key] === undefined ? baseTotals[key] : statedTotals[key]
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

  return answer(record, notUpdated)
})

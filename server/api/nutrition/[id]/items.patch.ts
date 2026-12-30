import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod/v3'

import { requireAuth } from '../../../utils/auth-guard'
import {
  buildZonedDateTimeFromUtcDate,
  getUserTimezone,
  parseCalendarDate,
  parseDateTimeInTimezone
} from '../../../utils/date'
import {
  applyItemEdit,
  keepAtNextSync,
  pickChangedFields,
  separateDuplicateIds
} from '../../../utils/nutrition/items'
import { assertPlausibleFood } from '../../../utils/nutrition/limits'
import { pickUnstatedMealTime } from '../../../utils/nutrition/meal-pattern'
import { getUserNutritionSettings } from '../../../utils/nutrition/settings'
import { deletedEntries, withDeletions } from '../../../utils/nutrition/synced-day'
import {
  isPlainWater,
  normalizeFluidFields,
  recalculateTotalsAfterItemChange
} from '../../../utils/nutrition/totals'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../../utils/repositories/nutritionRepository'
import { metabolicService } from '../../../utils/services/metabolicService'
import { nutritionPlanService } from '../../../utils/services/nutritionPlanService'

const ABSORPTION_TYPES = ['RAPID', 'FAST', 'BALANCED', 'DENSE', 'HYPER_LOAD'] as const
const LEGACY_ABSORPTION_TYPE_MAP: Record<string, (typeof ABSORPTION_TYPES)[number]> = {
  SIMPLE: 'RAPID',
  INTERMEDIATE: 'FAST',
  COMPLEX: 'BALANCED'
}

function normalizeAbsorptionType(value: unknown) {
  if (value == null || value === '') return undefined
  const normalized = String(value).toUpperCase()
  return LEGACY_ABSORPTION_TYPE_MAP[normalized] || normalized
}

// A field that is left out stays left out: in an update it keeps its stored value
function emptyAsZero(value: unknown) {
  return value === null || value === '' ? 0 : value
}

const OptionalNumber = z.preprocess(emptyAsZero, z.coerce.number().optional())

const OptionalText = z.preprocess((value) => value ?? undefined, z.string().optional())

function foodValues(item: Record<string, any>) {
  const fields = [
    'calories',
    'protein',
    'carbs',
    'fat',
    'fiber',
    'sugar',
    'amount',
    'unit',
    'absorptionType'
  ]
  return Object.fromEntries(
    fields.filter((field) => item[field] !== undefined).map((field) => [field, item[field]])
  )
}

const ItemSchema = z.object({
  id: OptionalText,
  name: z.string(),
  calories: OptionalNumber,
  protein: OptionalNumber,
  carbs: OptionalNumber,
  fat: OptionalNumber,
  fiber: z.coerce.number().optional(),
  sugar: z.coerce.number().optional(),
  water_ml: z.coerce.number().optional(),
  amount: z.preprocess((value) => value ?? undefined, z.coerce.number().optional()),
  unit: OptionalText,
  logged_at: OptionalText,
  absorptionType: z.preprocess(normalizeAbsorptionType, z.enum(ABSORPTION_TYPES).optional())
})

const PatchSchema = z.object({
  action: z.enum(['add', 'update', 'delete']),
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snacks']),
  item: ItemSchema.optional(),
  // The item and its meal as the editor opened them. Older clients do not send these.
  original: z.record(z.any()).nullish(),
  originalMealType: z.enum(['breakfast', 'lunch', 'dinner', 'snacks']).nullish().catch(null),
  // The athlete picked the meal of a new item, it is not the one the form suggested
  mealChosen: z.boolean().optional(),
  // The editor put another food from the database in this item's place
  replaced: z.boolean().optional(),
  // The editor showed the energy and macros for the amount it sends
  nutrientsMatchAmount: z.boolean().optional(),
  itemId: z.preprocess((value) => (value === null ? undefined : value), z.string().optional())
})

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** The moment a time names, with its seconds, which a clock time would lose otherwise. */
function toInstant(value: string, day: Date, timezone: string) {
  const at = parseDateTimeInTimezone(value, timezone, day)
  const [, seconds] = /^\d{1,2}:\d{2}:(\d{2}(?:\.\d+)?)$/.exec(value.trim()) ?? []
  return at && seconds ? new Date(at.getTime() + Math.floor(Number(seconds) * 1000)) : at
}

/**
 * Of equal foods, the ones whose time is the sent one: exactly, or else as exactly as the sent one
 * is written. Servings of the very same time are as good as one: no client can tell them apart.
 */
function findOfSentTime<T extends { food: any }>(
  equal: T[],
  sent: string,
  day: Date,
  timezone: string
): T[] {
  // Foods of older imports have their time in `date`
  const timeOf = ({ food }: T) => food.logged_at ?? food.date
  const asWritten = equal.filter((entry) => timeOf(entry) === sent)
  const sentAt = DAY_ONLY.test(sent) ? null : toInstant(sent, day, timezone)
  if (asWritten.length || !sentAt) return asWritten.slice(0, 1)
  const [, seconds, fraction] = /\d:\d{2}(:\d{2}(\.\d+)?)?/.exec(sent) ?? []
  const precision = fraction ? 1 : seconds ? 1000 : 60_000
  const near: { entry: T; at: number }[] = []
  for (const entry of equal) {
    const stored = timeOf(entry)
    const at = typeof stored === 'string' && toInstant(stored, day, timezone)?.getTime()
    if (at === sentAt.getTime()) return [entry]
    if (at !== false && at !== undefined) {
      if (Math.floor(at / precision) === Math.floor(sentAt.getTime() / precision)) {
        near.push({ entry, at })
      }
    }
  }
  const isOneMoment = near.every(({ at }) => at === near[0]!.at)
  return (isOneMoment ? near.slice(0, 1) : near).map(({ entry }) => entry)
}

/**
 * The food that an app which sends no ID means. Of equal ones it is the one of the sent time, else
 * the last logged one, unless the time must match.
 */
function findUnidentified(
  items: any[],
  wanted: { name: string; calories?: number; logged_at?: string },
  day: Date,
  timezone: string,
  { timeMustMatch = false } = {}
) {
  const equal = items
    .map((food, index) => ({ food, index }))
    .filter(
      ({ food }) =>
        food.name === wanted.name && Math.abs((food.calories || 0) - (wanted.calories || 0)) < 1
    )
  const sent = wanted.logged_at?.trim()
  const ofSentTime = sent ? findOfSentTime(equal, sent, day, timezone) : []
  if (ofSentTime.length === 1) return ofSentTime[0]!.index
  // A time that fits several servings does not say which one to delete
  if (ofSentTime.length > 1 && timeMustMatch) return -1
  // A day alone, or what is no time at all, names no serving
  const namesTime =
    sent && !DAY_ONLY.test(sent) && Boolean(parseDateTimeInTimezone(sent, timezone, day))
  // A repeated request must not take another serving once the one it named is gone
  if (namesTime && timeMustMatch) return -1
  const timeOf = (food: any) => Date.parse(food.logged_at) || 0
  const lastLogged = (ofSentTime.length ? ofSentTime : equal).sort(
    (a, b) => timeOf(a.food) - timeOf(b.food) || a.index - b.index
  )
  return lastLogged.at(-1)?.index ?? -1
}

function rejectAmount(): never {
  throw createError({ statusCode: 400, message: 'The amount must be greater than zero' })
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const userId = user.id
  const id = getRouterParam(event, 'id')
  const body = await readBody(event)

  let parsed: any
  try {
    parsed = PatchSchema.parse(body)
  } catch (err: any) {
    throw createError({
      statusCode: 400,
      message: `Invalid request body: ${err.message}`
    })
  }
  if (parsed.action === 'add') assertPlausibleFood(parsed.item)

  let nutrition
  if (/^\d{4}-\d{2}-\d{2}$/.test(id!)) {
    const date = parseCalendarDate(id!)
    if (!date) {
      throw createError({ statusCode: 400, message: `Invalid calendar date: ${id}` })
    }
    nutrition = await nutritionRepository.getByDate(userId, date)
    if (!nutrition && parsed.action === 'add') {
      const created = await saveItems(userId, parsed, {
        date,
        breakfast: [],
        lunch: [],
        dinner: [],
        snacks: []
      })
      if (created) return created
      // Another device created the day with its first meal. Apply ours to that version.
      nutrition = await nutritionRepository.getByDate(userId, date)
    }
  } else {
    nutrition = await nutritionRepository.getById(id!, userId)
  }

  if (!nutrition) throw createError({ statusCode: 404, message: 'Nutrition entry not found' })
  const saved = await saveItems(userId, parsed, nutrition)
  if (saved) return saved
  throw createError({
    statusCode: 409,
    message: 'This nutrition entry was updated elsewhere. Please refresh and try again.'
  })
})

async function saveItems(userId: string, parsed: any, nutrition: any) {
  const {
    action,
    item,
    itemId,
    original,
    originalMealType,
    replaced,
    nutrientsMatchAmount,
    mealChosen
  } = parsed
  let mealType = parsed.mealType
  const mealsList = ['breakfast', 'lunch', 'dinner', 'snacks']
  const expectedUpdatedAt = nutrition.updatedAt
  // With the food as it is stored now, the editor can keep what was typed and be saved again
  const rejectStaleEditor = (): never => {
    const storedIn = mealsList.find((m) =>
      ((nutrition[m] as any[]) || []).some((i) => i?.id === item?.id)
    )
    const stored =
      item?.id && (nutrition[storedIn!] as any[] | undefined)?.find((i) => i?.id === item.id)
    throw createError({
      statusCode: 409,
      message: 'This nutrition entry was updated elsewhere. Please refresh and try again.',
      data: { reload: true, ...(stored ? { stored, mealType: storedIn } : {}) }
    })
  }

  if (action === 'update' && item?.id && originalMealType) {
    const storedMealType = mealsList.find((m) =>
      ((nutrition[m] as any[]) || []).some((i) => i?.id === item.id)
    )
    if (storedMealType && storedMealType !== originalMealType) {
      // Moved elsewhere since the editor opened. It stays there unless this edit moves it as well.
      if (mealType === originalMealType) mealType = storedMealType
      else if (mealType !== storedMealType) rejectStaleEditor()
    }
  }

  const currentItems = (nutrition[mealType] as any[]) || []
  let updatedItems = [...currentItems]
  let movedFromMeal: string | null = null
  let movedFromMealItems: any[] | null = null

  const countById = (items: any[], targetId: string) =>
    items.filter((i) => i?.id === targetId).length
  const countInDay = (targetId: string) =>
    mealsList.reduce((n, m) => n + countById((nutrition[m] as any[]) || [], targetId), 0)
  // Which item was meant is unknown, so change none of them. Separate their IDs so that the
  // reloaded list can be edited.
  const rejectAmbiguousId = async () => {
    const separated = await nutritionRepository.updateWithVersionCheck(
      nutrition.id,
      expectedUpdatedAt,
      separateDuplicateIds(nutrition)
    )
    throw createError({
      statusCode: 409,
      message:
        separated === CONCURRENT_UPDATE_CONFLICT
          ? 'This nutrition entry was updated elsewhere. Please refresh and try again.'
          : 'More than one food item had this ID. They are now separate. Open the item again to change it.',
      data: { reload: true }
    })
  }

  if (action === 'add') {
    if (!item) throw createError({ statusCode: 400, message: 'Item is required for add' })
    if (item.amount !== undefined && !(item.amount > 0)) rejectAmount()
    // A past day has no "now": the entry gets the time of its meal
    let loggedAt = item.logged_at
    if (!loggedAt) {
      const timezone = await getUserTimezone(userId)
      const settings = await getUserNutritionSettings(userId)
      const time = pickUnstatedMealTime({
        mealType,
        mealPattern: settings.mealPattern,
        dateStr: nutrition.date.toISOString().slice(0, 10),
        timezone
      })
      loggedAt = buildZonedDateTimeFromUtcDate(nutrition.date, time, timezone).toISOString()
    }
    const added = normalizeFluidFields({
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      ...item,
      logged_at: loggedAt,
      id: item.id || crypto.randomUUID(),
      source: 'manual',
      // Water logged here comes on top of what a food app reports
      ...(isPlainWater(item) ? { addsToSyncedTotal: true } : {}),
      // Keeps the food in that meal, also when it was eaten around a session
      ...(mealChosen ? { mealChosen: true } : {})
    })
    // A late retry must not bring back what was deleted since
    const isDeleted = item.id && deletedEntries(nutrition.rawJson).includes(item.id)
    if (item.id && (isDeleted || countInDay(item.id) > 0)) {
      // The answer to the first request was lost, so the same food is sent again
      const asStored = JSON.parse(JSON.stringify(added))
      if (isDeleted || currentItems.some((stored) => isDeepStrictEqual(stored, asStored))) {
        const { calories, protein, carbs, fat, fiber, sugar, waterMl } = nutrition
        return {
          success: true,
          mealType,
          items: currentItems,
          totals: { calories, protein, carbs, fat, fiber, sugar, waterMl }
        }
      }
      throw createError({
        statusCode: 409,
        message: 'A food item with this ID already exists on this day.',
        data: { exists: true }
      })
    }
    updatedItems.push(added)
  } else if (action === 'update') {
    if (!item) throw createError({ statusCode: 400, message: 'Item is required for update' })
    // Counted across meals: an update may also move the item, so either copy could be meant
    if (item.id && countInDay(item.id) > 1) await rejectAmbiguousId()

    let index: number
    if (item.id) {
      index = updatedItems.findIndex((i) => i.id === item.id)
    } else {
      // Fallback matching for items without IDs. A supplied ID is the identity, so
      // a same-named food in this meal must never stand in for it.
      // The sent time may be the new one of this edit
      index = findUnidentified(updatedItems, item, nutrition.date, await getUserTimezone(userId))
    }

    // If still not found, search in other meals if ID is provided
    if (index === -1 && item.id) {
      for (const m of mealsList) {
        if (m === mealType) continue
        const otherItems = (nutrition[m] as any[]) || []
        const otherIndex = otherItems.findIndex((i) => i.id === item.id)
        if (otherIndex !== -1) {
          // Found it in another meal! Remove it from there (in memory only) and
          // add it to the target mealType. Both changes are committed together
          // in the single atomic write below, so a cross-meal move can never
          // leave the item removed from the source meal without also being
          // added to the target meal (or vice versa).
          const remainingOtherItems = [...otherItems]
          const [foundItem] = remainingOtherItems.splice(otherIndex, 1)
          movedFromMeal = m
          movedFromMealItems = remainingOtherItems

          // Update the local list and set the index
          index = updatedItems.length
          updatedItems.push(foundItem!.mealType ? { ...foundItem!, mealType } : foundItem!)
          break
        }
      }
    }

    if (index === -1) throw createError({ statusCode: 404, message: 'Item not found in any meal' })

    const edit = original
      ? pickChangedFields(updatedItems[index], original, item, { nutrientsMatchAmount })
      : item
    if (!edit) return rejectStaleEditor()

    // Another food is stored whole, so it needs a portion of its own
    if (replaced && item.amount !== undefined && !(item.amount > 0)) rejectAmount()

    if (
      edit.amount !== undefined &&
      !(edit.amount > 0) &&
      // An item stored without an amount can still be edited
      edit.amount !== (Number(updatedItems[index].amount) || 0)
    ) {
      rejectAmount()
    }

    // Update the item and ensure it has an ID now
    const stored = updatedItems[index]
    updatedItems[index] = {
      // A replacement is stored whole, also where its values equal those of the old food
      ...applyItemEdit(updatedItems[index], replaced ? { ...edit, ...foodValues(item) } : edit, {
        replaced
      }),
      id: updatedItems[index].id || item.id || crypto.randomUUID(),
      ...(movedFromMeal ? { ...keepAtNextSync(updatedItems[index], 'Meal'), mealChosen: true } : {})
    }
    assertPlausibleFood(updatedItems[index], stored)
  } else if (action === 'delete') {
    if (!itemId && !item)
      throw createError({
        statusCode: 400,
        message: 'itemId or item details are required for delete'
      })

    const targetId = itemId || item?.id
    if (targetId) {
      // Only this meal matters here: a delete never reaches into another one
      if (countById(currentItems, targetId) > 1) await rejectAmbiguousId()
      updatedItems = updatedItems.filter((i) => i.id !== targetId)
    } else if (item) {
      const timezone = await getUserTimezone(userId)
      const index = findUnidentified(updatedItems, item, nutrition.date, timezone, {
        timeMustMatch: true
      })
      if (index !== -1) {
        updatedItems.splice(index, 1)
      }
    }

    // Reporting success here would tell the athlete that the food is gone
    if (updatedItems.length === currentItems.length) {
      throw createError({ statusCode: 404, message: 'Item not found in this meal' })
    }
  }

  // Build every field this mutation touches into a single payload: the meal
  // array(s) and the recalculated totals. Recalculating totals from the
  // in-memory state (rather than re-reading from the DB after a first
  // write) lets the whole mutation land in one atomic statement.
  const mealChanges: Record<string, any[]> = { [mealType]: updatedItems }
  if (movedFromMeal && movedFromMealItems && movedFromMeal !== mealType) {
    mealChanges[movedFromMeal] = movedFromMealItems
  }

  const totals = recalculateTotalsAfterItemChange(nutrition, mealChanges)

  const data = { ...mealChanges, ...totals, ...withDeletions(nutrition, mealChanges) }
  const result = nutrition.id
    ? await nutritionRepository.updateWithVersionCheck(nutrition.id, expectedUpdatedAt, data)
    : await nutritionRepository.saveWithVersionCheck(userId, nutrition.date, null, {
        ...nutrition,
        ...data
      })
  if (result === CONCURRENT_UPDATE_CONFLICT) return null

  const updatedNutrition = result

  // REACTIVE: Trigger fueling plan update for the entry date
  try {
    await metabolicService.calculateFuelingPlanForDate(userId, updatedNutrition.date, {
      persist: true
    })
    await nutritionPlanService.reconcileLoggedMealsForDate(userId, updatedNutrition.date)
    await metabolicService.recloseDays(userId, [updatedNutrition.date])
  } catch (err) {
    console.error('[NutritionItemsPatch] Failed to trigger regeneration:', err)
  }

  return { success: true, mealType, items: updatedItems, totals }
}

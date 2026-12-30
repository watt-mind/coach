import { momentOfCall } from './assumed-time'
import { FUELING_SPORT_SETTINGS_SELECT } from '../nutrition-domain/energy'
import { refuseWrite } from './write-refusal'
import { parseToolDateRange } from './date-range'
import { tool } from 'ai'
import { z } from 'zod/v3'
import { prisma } from '../db'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../repositories/nutritionRepository'
import {
  getStartOfDayUTC,
  formatUserDate,
  formatUserTime,
  formatDateUTC,
  getUserLocalDate,
  getEndOfLocalDateUTC,
  parseDateTimeInTimezone,
  parseCalendarDate,
  buildInvalidCalendarDateResult
} from '../../utils/date'
import { getProfileForItem } from '../nutrition-domain/absorption'
import { getUserNutritionSettings } from '../../utils/nutrition/settings'
import { metabolicService } from '../services/metabolicService'
import { getIntraWorkoutFluidStatus } from '../nutrition/intra-fluid'
import { mealRecommendationService } from '../services/mealRecommendationService'
import { nutritionPlanService } from '../services/nutritionPlanService'
import {
  classifyGlycogenPercentage,
  resolveWorkoutDurationMin
} from '../nutrition-domain/metabolic-simulation'
import { hasNoDuration } from '../planned-workout-kind'
import type { AiSettings } from '../ai-user-settings'
import type { ChatToolExecutionContext, ChatToolRefusal } from '../chat/turns'
import {
  holdsNutrients,
  isDrinkEntry,
  normalizeFluidFields,
  recalculateNutritionTotals,
  recalculateTotalsAfterItemChange
} from '../nutrition/totals'
import { assertPlausibleFood, assertPlausibleDay } from '../nutrition/limits'
import { applyItemEdit, separateDuplicateIds } from '../nutrition/items'
import { isUsablePlanMeal } from '../nutrition/plan-meal-schema'
import { loadMealMarker } from '../nutrition/excluded-meals'
import { applyPlanTargets } from '../nutrition/canonical-targets'
import { withDeletions } from '../nutrition/synced-day'
import { knownIntake } from '../../../shared/nutrition-intake'
import {
  mealTypeForSlotName,
  pickMealScheduledTime,
  pickSlotScheduledTime,
  pickUnstatedMealTime
} from '../nutrition/meal-pattern'
import {
  nutritionDatabaseService,
  calculatePortionNutrients
} from '../services/nutritionDatabaseService'
import { bodyMetricResolver } from '../services/bodyMetricResolver'

const parseToolDateInput = (field: string, value: string, input: Record<string, unknown>) => {
  const parsed = parseCalendarDate(value)
  if (!parsed) {
    return { error: refuseWrite(buildInvalidCalendarDateResult(field, value, input)) }
  }
  return { date: parsed }
}

const parseOptionalToolDateInput = (
  field: string,
  value: string | undefined,
  input: Record<string, unknown>,
  timezone: string
) => {
  if (!value) {
    return { date: getUserLocalDate(timezone) }
  }

  return parseToolDateInput(field, value, input)
}

const formatMealItems = (items: any, timezone: string) => {
  if (!Array.isArray(items)) return []
  // What an app sent before is bookkeeping, and can differ from the food as it is now
  return items.map(({ uploadedAs, uploadedValues, ...item }: any) => ({
    ...item,
    logged_at_local: (() => {
      const parsed = parseDateTimeInTimezone(item.logged_at || item.date, timezone)
      return parsed ? formatUserTime(parsed, timezone) : null
    })()
  }))
}

function foodName(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(
      /^(?:the|an?|der|die|das|ein|eine|le|la|les|un|une|el|los|las|il|lo|i|gli|una|de|het|een|az) /,
      ''
    )
    .replace(/^l['’]/, '')
}

function changedEntry(entry: string) {
  return {
    message: `This entry is now ${entry}. Nothing was deleted. Call get_nutrition_log and confirm the entry.`
  }
}

const SAVE_CONFLICT = {
  error: 'The nutrition log kept changing while saving. Nothing was saved. Try again.'
}

/** What the chat passes along with a call. Other callers of the tools pass nothing. */
const chatContext = (options: unknown) =>
  (options as { context?: Partial<ChatToolExecutionContext> } | undefined)?.context

/** Without the mark, the chat would confirm a refused change as done. */
const refused = (message: string) => ({ success: false, message })

/** The last change of each day that is still being saved. */
const runningDayChanges = new Map<string, Promise<void>>()

/**
 * The model logs several meals of a day in one step, and those calls run at the same time. They
 * wait for each other here, because each of them changes the same row.
 */
async function changeNutritionDay(
  ...args: Parameters<typeof writeNutritionDay>
): ReturnType<typeof writeNutritionDay> {
  const [userId, date] = args
  const key = `${userId}:${date.toISOString()}`
  const write = (runningDayChanges.get(key) ?? Promise.resolve()).then(() =>
    writeNutritionDay(...args)
  )
  const settled = write.then(
    () => undefined,
    () => undefined
  )
  runningDayChanges.set(key, settled)
  try {
    return await write
  } finally {
    if (runningDayChanges.get(key) === settled) runningDayChanges.delete(key)
  }
}

/**
 * Changes a day's log in one version-checked write. When the day changed since it was read, it is
 * read again and `change` runs on the new state. `change` returns a message to write nothing, which
 * the chat then treats as a refused change. An approved change is refused when the food it was
 * approved for is not the same in the state that would be written.
 */
async function writeNutritionDay(
  userId: string,
  date: Date,
  options: unknown,
  change: (
    day: any,
    checkFood: (item: Record<string, any>, stored?: unknown) => void
  ) => { data: Record<string, any> } | { message: string }
): Promise<
  { saved: any } | { rejected: ReturnType<typeof refused> | typeof SAVE_CONFLICT | ChatToolRefusal }
> {
  // The days after an ended one start from the food that was logged for it.
  const withDaysClosed = async (saved: any) => {
    await metabolicService.recloseDays(userId, [date])
    return { saved }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const day = await nutritionRepository.getByDate(userId, date)
    const refusal = chatContext(options)?.refuseIfChanged?.(day)
    if (refusal) return { rejected: refuseWrite(refusal) }
    let result
    const foods = new Set<string>()
    let checking = ''
    try {
      result = change(day, (item, stored) => {
        checking = String(item.name || item.product_name || item.id).trim()
        assertPlausibleFood(item, stored)
        foods.add(checking)
        checking = ''
      })
      if (!('data' in result)) return { rejected: refuseWrite(refused(result.message)) }
      assertPlausibleDay(result.data, day)
    } catch (error: any) {
      if (error?.statusCode !== 400) throw error
      const food = checking || Array.from(foods).join(', ')
      const message = food ? `For ${food} — ${error.message} Nothing was saved.` : error.message
      return { rejected: refuseWrite(refused(message)) }
    }

    if (day) {
      const saved = await nutritionRepository.updateWithVersionCheck(
        day.id,
        day.updatedAt,
        result.data,
        undefined,
        day
      )
      if (saved !== CONCURRENT_UPDATE_CONFLICT) return withDaysClosed(saved)
      continue
    }

    try {
      return withDaysClosed(await nutritionRepository.create({ userId, date, ...result.data }))
    } catch (error) {
      // Another write created the day first
      if ((error as any)?.code !== 'P2002') throw error
    }
  }

  return { rejected: refuseWrite(SAVE_CONFLICT) }
}

function summarizeIntake(
  days: Parameters<typeof knownIntake>[0][],
  field: Parameters<typeof knownIntake>[1]
) {
  const values = days.map((day) => knownIntake(day, field)).filter((value) => value !== null)
  if (!values.length) return { total: null, average: null }
  const total = values.reduce((sum, value) => sum + value, 0)
  return { total, average: Math.round(total / values.length) }
}

const roundedIntake = (day: any, field: Parameters<typeof knownIntake>[1]) => {
  const value = knownIntake(day ?? {}, field)
  return value === null ? null : Math.round(value)
}

/** Accepts HH:mm on the given day, or a full ISO timestamp, in the athlete's timezone. */
const toInstant = (value: string, date: Date, timezone: string) =>
  parseDateTimeInTimezone(value, timezone, date)?.toISOString() ?? value

/**
 * The moment an item was consumed, on the day it is logged for. Without an offset the time is local.
 * A timestamp on another local day keeps its clock time only: the model often names a wrong day.
 */
const toLoggedInstant = (value: string, day: string, dateUtc: Date, timezone: string) => {
  const parsed = parseDateTimeInTimezone(value, timezone, dateUtc)
  if (!parsed) return value
  return formatUserDate(parsed, timezone) === day
    ? parsed.toISOString()
    : toInstant(formatUserTime(parsed, timezone, 'HH:mm:ss'), dateUtc, timezone)
}

/** The time the model passed, if it is one: a bare date or words such as "noon" are not. */
const passedTime = (value: string | undefined, day: Date, timezone: string) =>
  value &&
  /^(\d{4}-\d{2}-\d{2}[T ])?\d{1,2}:\d{2}/.test(value.trim()) &&
  parseDateTimeInTimezone(value, timezone, day)
    ? value
    : undefined

const CURRENT_STATUS = z
  .string()
  .optional()
  .describe('The status of that planned meal as last read, such as PLANNED or DONE.')

const CURRENT_TITLE = z
  .string()
  .optional()
  .describe(
    'The exact title of that planned meal as last read. Always send it: when another meal has taken its place, nothing is changed.'
  )

const EMPTY_PORTION_MESSAGE =
  'An amount must be greater than zero. Nothing was saved. Ask the user for the amount, or use delete_nutrition_item to remove the food.'

const isEmptyPortion = (item: { amount?: number; quantity?: string }) =>
  (item.amount !== undefined && !(item.amount > 0)) ||
  /^-\s*\d|^0+([.,]0+)?(?![\d.,%])/.test(item.quantity?.trim() ?? '')

const UNUSABLE_MEAL_MESSAGE =
  'The meal must be an object with a title and its calories or macros, such as { "title": "Tofu curry", "totals": { "kcal": 650, "carbs": 80, "protein": 30, "fat": 20 } }. Nothing was saved. Pass the whole meal from get_meal_recommendations, or one with these values.'

const NEGATIVE_VALUE_MESSAGE =
  'Calories, macros and fluid cannot be negative. Nothing was saved. To take food off the log, use delete_nutrition_item; to correct a logged item, use patch_nutrition_items with its right values.'

const NUTRIENT_FIELDS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'fiber',
  'sugar',
  'water_ml'
] as const

const hasNegativeValue = (item: Partial<Record<(typeof NUTRIENT_FIELDS)[number], number>>) =>
  NUTRIENT_FIELDS.some((field) => (item[field] ?? 0) < 0)

/** What clearing the drinks of a day takes away: one with calories or macros is food as well. */
const isClearedWithHydration = (item: any) => isDrinkEntry(item) && !holdsNutrients(item)

/** Water and meals of the athlete's own slots are stored under snacks, but are no snacks. */
export const isOrdinarySnack = (item: any) => {
  if (isDrinkEntry(item)) return false
  const slot = /^\[(.+?)\]/.exec(String(item?.name || ''))?.[1]
  return !slot || mealTypeForSlotName(slot) === 'snacks'
}

const UNKNOWN_NUTRITION_MESSAGE =
  'No energy or macro data for this item. Its nutrition is unknown, not zero: do not log it with zero values. Ask the user for the label values, or estimate them and say so.'

export const nutritionTools = (userId: string, timezone: string, aiSettings: AiSettings) => ({
  get_nutrition_log: tool({
    description:
      'Get nutrition data for specific dates. Use this when the user asks about their eating, meals, macros, or calories. Returns detailed meal logs.',
    inputSchema: z.object({
      start_date: z.string().describe('Start date in ISO format (YYYY-MM-DD)'),
      end_date: z
        .string()
        .optional()
        .describe('End date in ISO format (YYYY-MM-DD). If not provided, defaults to start_date')
    }),
    execute: async ({ start_date, end_date }) => {
      const range = parseToolDateRange(start_date, end_date || start_date)
      if ('error' in range) return range.error
      const start = range.start!
      const end = range.end!

      const nutritionEntries = await nutritionRepository.getForUser(userId, {
        startDate: start,
        endDate: end,
        select: {
          id: true,
          date: true,
          calories: true,
          protein: true,
          carbs: true,
          fat: true,
          fiber: true,
          sugar: true,
          waterMl: true,
          breakfast: true,
          lunch: true,
          dinner: true,
          snacks: true,
          aiAnalysis: true
        }
      })

      if (nutritionEntries.length === 0) {
        return { message: 'No nutrition data found for the specified date range' }
      }

      const calories = summarizeIntake(nutritionEntries, 'calories')
      const protein = summarizeIntake(nutritionEntries, 'protein')
      const carbs = summarizeIntake(nutritionEntries, 'carbs')
      const fat = summarizeIntake(nutritionEntries, 'fat')
      return {
        count: nutritionEntries.length,
        date_range: {
          start: start_date,
          end: end_date || start_date
        },
        entries: nutritionEntries.map((entry) => ({
          id: entry.id,
          date: formatDateUTC(entry.date),
          macros: {
            calories: knownIntake(entry, 'calories'),
            protein: roundedIntake(entry, 'protein'),
            carbs: roundedIntake(entry, 'carbs'),
            fat: roundedIntake(entry, 'fat'),
            fiber: entry.fiber ? Math.round(entry.fiber) : null,
            sugar: entry.sugar ? Math.round(entry.sugar) : null,
            water_ml: entry.waterMl
          },
          meals: {
            breakfast: formatMealItems(entry.breakfast, timezone),
            lunch: formatMealItems(entry.lunch, timezone),
            dinner: formatMealItems(entry.dinner, timezone),
            snacks: formatMealItems(entry.snacks, timezone)
          },
          ai_analysis: entry.aiAnalysis || null
        })),
        totals: {
          calories: calories.total,
          protein: protein.total,
          carbs: carbs.total,
          fat: fat.total,
          water_ml: nutritionEntries.reduce((sum, e) => sum + (e.waterMl || 0), 0)
        },
        averages: {
          // Average based only on days where something was actually logged, matching dashboard history
          calories: calories.average,
          protein: protein.average,
          carbs: carbs.average
        }
      }
    }
  }),

  log_nutrition_meal: tool({
    description:
      'Log food and drink items to a specific meal (breakfast, lunch, dinner, snacks, or custom slots like "Sport"). Call this when the user says "I ate X", "Add X to my lunch", or when logging beverages consumed with a meal. If the user references a relative day like "yesterday" or "last night", first call `resolve_temporal_reference` and pass its `resolved_date` here. If the user says a meal is the same as a past meal or date (for example, "same as yesterday" or "same as 2026-03-01"), first call `get_nutrition_log` for that historical date and reuse the actual logged meal data instead of estimating from memory. If the portion differs, scale the retrieved calories and macros proportionally to the new amount. If the user names a time ("at 09:15", "around noon"), you MUST pass it as `logged_at` in 24-hour HH:mm ("12:00" for "around noon"); without it the scheduled time of the meal is saved, and the current time for a snack or for a meal logged today before or around its usual time. For "instant" or "just now" logging, you MUST first call `get_current_time` and pass its `iso` value as `logged_at`; HH:mm is for a clock time the user names. The AI should estimate macros for the items only when no historical reference or exact nutrition data is available. Water and zero-calorie drinks MUST be logged with 0 calories and 0 macros.',
    inputSchema: z
      .object({
        date: z.string().describe('Date in ISO format (YYYY-MM-DD)'),
        meal_type: z
          .string()
          .describe(
            'The meal category (breakfast, lunch, dinner, snacks, or any custom slot name defined by the user)'
          ),
        meal_stated: z
          .boolean()
          .optional()
          .describe(
            'True only when the user named the meal themselves ("for lunch"), not when you inferred it from the time or the food. The food then counts for that meal, also when it was eaten around a workout.'
          ),
        items: z.array(
          z.object({
            name: z.string().describe('Name of the food item'),
            calories: z.number().describe('Calories'),
            protein: z.number().describe('Protein in grams'),
            carbs: z.number().describe('Carbs in grams'),
            fat: z.number().describe('Fat in grams'),
            fiber: z.number().optional().describe('Fiber in grams'),
            sugar: z.number().optional().describe('Sugar in grams'),
            absorption_type: z
              .enum(['RAPID', 'FAST', 'BALANCED', 'DENSE', 'HYPER_LOAD'])
              .optional()
              .describe('How fast the food is absorbed'),
            quantity: z.string().optional().describe('Quantity description (e.g. "1 cup", "100g")'),
            water_ml: z
              .number()
              .optional()
              .describe('Optional fluid volume in ml when item is a drink'),
            logged_at: z
              .string()
              .optional()
              .describe(
                'Local time (e.g. "08:30") or ISO timestamp when the item was consumed. Required whenever the user names a time: pass that time in 24-hour HH:mm ("12:00" for "around noon"). For "instant" or "just now" logging, pass the `iso` value of get_current_time unchanged.'
              )
          })
        )
      })
      // Food of today without a time was eaten by now, not by the time of an approval.
      .transform((input) => {
        const now = new Date()
        const today = formatDateUTC(getUserLocalDate(timezone, now), 'yyyy-MM-dd')
        const day = parseCalendarDate(input.date)
        if (input.date !== today || !day) return input
        return {
          ...input,
          items: input.items.map((item) =>
            passedTime(item.logged_at, day, timezone)
              ? item
              : { ...item, assumed_time: momentOfCall(timezone, now) }
          )
        }
      }),
    execute: async ({ date, meal_type, meal_stated, items }, options) => {
      const parsedDate = parseToolDateInput('date', date, { date, meal_type, items })
      if ('error' in parsedDate) return parsedDate.error

      if (items.some(isEmptyPortion)) return refuseWrite({ error: EMPTY_PORTION_MESSAGE })
      if (items.some(hasNegativeValue)) return refuseWrite({ error: NEGATIVE_VALUE_MESSAGE })

      const dateUtc = parsedDate.date
      const settings = await getUserNutritionSettings(userId)
      const todayStr = formatDateUTC(getUserLocalDate(timezone), 'yyyy-MM-dd')
      const isToday = date === todayStr

      // Dynamic Mapping: Map custom slots to 'snacks' but preserve intent in item names
      const standardTypes = ['breakfast', 'lunch', 'dinner', 'snacks']
      const targetMealType = standardTypes.includes(meal_type.toLowerCase())
        ? (meal_type.toLowerCase() as 'breakfast' | 'lunch' | 'dinner' | 'snacks')
        : 'snacks'

      const customSlotPrefix = !standardTypes.includes(meal_type.toLowerCase())
        ? `[${meal_type}] `
        : ''

      // Add IDs to items and normalize logged_at
      const itemsWithIds = items.map((entry) => {
        const { assumed_time, ...item } = entry as typeof entry & { assumed_time?: string }
        let normalizedLoggedAt = passedTime(item.logged_at, dateUtc, timezone)

        // Without a time the schedule of the meal counts, or the moment of the call for a snack
        // and for a meal logged today before or around its usual time.
        if (!normalizedLoggedAt) {
          // A custom slot is stored under 'snacks', but its own scheduled time is in the meal
          // pattern.
          const slotTime = pickSlotScheduledTime(meal_type, settings.mealPattern)
          // An approved call for today brings its own time; without one the day was still ahead.
          const reported =
            assumed_time ||
            (isToday && !chatContext(options)?.isApproved ? new Date().toISOString() : undefined)
          if (reported) {
            const now = new Date(reported)
            const time = pickUnstatedMealTime({
              mealType: targetMealType,
              mealPattern: settings.mealPattern,
              slotTime,
              dateStr: date,
              timezone,
              now
            })
            // The instant, as a clock time names two of them when the clocks go back. A meal eaten
            // well before its usual time was not eaten at that time, which is still ahead.
            const isNow = time === formatUserDate(now, timezone, 'HH:mm')
            const isAhead = Date.parse(toInstant(time, dateUtc, timezone)) > now.getTime()
            normalizedLoggedAt = isNow || isAhead ? reported : time
          } else {
            normalizedLoggedAt =
              slotTime || pickMealScheduledTime(targetMealType, settings.mealPattern)
          }
        }

        normalizedLoggedAt = toLoggedInstant(normalizedLoggedAt, date, dateUtc, timezone)

        return normalizeFluidFields({
          id: crypto.randomUUID(),
          ...item,
          name: `${customSlotPrefix}${item.name}`,
          absorptionType: item.absorption_type || 'BALANCED',
          logged_at: normalizedLoggedAt,
          ...(meal_stated && { mealChosen: true })
        })
      })

      const write = await changeNutritionDay(userId, dateUtc, options, (day, checkFood) => {
        for (const item of itemsWithIds) checkFood(item)
        const meals = { [targetMealType]: [...(day?.[targetMealType] || []), ...itemsWithIds] }
        return { data: { ...meals, ...recalculateTotalsAfterItemChange(day || {}, meals) } }
      })
      if ('rejected' in write) return write.rejected

      const updatedNutrition = write.saved
      await nutritionPlanService.reconcileAfterChange(userId, dateUtc, timezone)

      try {
        await prisma.auditLog.create({
          data: {
            userId,
            action: 'LOG_NUTRITION_MEAL',
            resourceType: 'Nutrition',
            resourceId: updatedNutrition.id,
            metadata: {
              date,
              meal_type,
              itemCount: items.length,
              calories: updatedNutrition.calories
            }
          }
        })
      } catch (e) {
        console.error('[NutritionTool] Failed to create audit log:', e)
      }

      return {
        message: `Successfully logged ${items.length} item(s) to ${meal_type} for ${date}`,
        totals: {
          calories: updatedNutrition.calories,
          protein: Math.round(updatedNutrition.protein || 0),
          carbs: Math.round(updatedNutrition.carbs || 0),
          fat: Math.round(updatedNutrition.fat || 0),
          water_ml: updatedNutrition.waterMl || 0
        },
        logged_times: itemsWithIds.map(({ id, name, logged_at }, index) => ({
          item_id: id,
          name,
          // A scheduled time from the settings may be unreadable, and the meal is saved by now.
          local_time: Number.isNaN(Date.parse(logged_at))
            ? logged_at
            : formatUserTime(new Date(logged_at), timezone),
          assumed: !passedTime(items[index]?.logged_at, dateUtc, timezone)
        })),
        ...(items.some((item) => !passedTime(item.logged_at, dateUtc, timezone)) && {
          time_note: `No readable time was passed for the items marked assumed. If the user named one, correct it now with patch_nutrition_items (meal_type "${targetMealType}", HH:mm); otherwise mention the saved time.`
        }),
        current_meal_items: (updatedNutrition as any)[targetMealType]
      }
    }
  }),

  log_hydration_intake: tool({
    description:
      'Log hydration volume in ml/L/oz. Use mode="SET" to overwrite the daily total or mode="ADD" (default) to append. If the user references a relative day like "yesterday" or "last night", first call `resolve_temporal_reference` and pass its `resolved_date` here. DO NOT use this for drinks consumed as part of a meal (e.g. breakfast coffee); use log_nutrition_meal for those instead.',
    inputSchema: z
      .object({
        date: z.string().describe('Date in ISO format (YYYY-MM-DD)'),
        volume_ml: z.number().min(0).describe('Hydration volume in ml'),
        mode: z
          .enum(['ADD', 'SET'])
          .default('ADD')
          .describe('Whether to add to current total or set a new absolute total'),
        logged_at: z
          .string()
          .optional()
          .describe(
            'Local 24-hour time (HH:mm, "12:00" for "around noon") or ISO timestamp when the fluid was consumed. Required whenever the user names a time; without it the current time is saved.'
          )
      })
      // A drink without a time gets the clock time of the call, on the day it is logged for.
      .transform((input) => {
        const now = new Date()
        const day = parseCalendarDate(input.date)
        if (!day || passedTime(input.logged_at, day, timezone)) return input
        const isToday = input.date === formatDateUTC(getUserLocalDate(timezone, now), 'yyyy-MM-dd')
        return {
          ...input,
          assumed_time: isToday
            ? momentOfCall(timezone, now)
            : formatUserTime(now, timezone, 'HH:mm:ss')
        }
      }),
    // SET removes the plain drinks logged so far.
    needsApproval: async (input) => input?.mode === 'SET' && aiSettings.aiRequireToolApproval,
    execute: async (input, options) => {
      const { date, volume_ml, mode, logged_at, assumed_time } = input as typeof input & {
        assumed_time?: string
      }
      const parsedDate = parseToolDateInput('date', date, { date, volume_ml, mode, logged_at })
      if ('error' in parsedDate) return parsedDate.error

      const dateUtc = parsedDate.date
      const volume = Math.round(volume_ml)
      // A day's total can be zero, a drink can't.
      if (!(volume >= (mode === 'SET' ? 0 : 1))) {
        return refuseWrite({
          success: false,
          error:
            'The amount must be greater than zero. Nothing was saved. To take a drink back, use delete_hydration, or mode="SET" with the right total of the day.'
        })
      }

      const normalizedLoggedAt = toLoggedInstant(
        passedTime(logged_at, dateUtc, timezone) || assumed_time || new Date().toISOString(),
        date,
        dateUtc,
        timezone
      )
      const loggedAtDate = new Date(normalizedLoggedAt)
      const hydrationItem = normalizeFluidFields({
        id: crypto.randomUUID(),
        name: 'Water',
        water_ml: volume,
        amount: volume,
        unit: 'ml',
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        entryType: 'HYDRATION',
        logged_at: normalizedLoggedAt,
        source: 'ai'
      })

      const write = await changeNutritionDay(userId, dateUtc, options, (day) => {
        const changes: Record<string, any> = {}
        const added: Record<string, any> =
          mode === 'ADD'
            ? { ...hydrationItem, addsToSyncedTotal: true }
            : { ...hydrationItem, setsHydrationTotal: true }

        // SET clears the plain drinks; the new total covers everything else logged so far
        if (day && mode === 'SET') {
          for (const m of ['breakfast', 'lunch', 'dinner', 'snacks'] as const) {
            const items = (day[m] as any[]) || []
            if (items.length > 0) {
              changes[m] = items
                .filter((i) => !isClearedWithHydration(i))
                .map((i) =>
                  i && typeof i === 'object' ? { ...i, coveredByHydrationTotal: true } : i
                )
            }
          }
        }

        changes.snacks = [...(changes.snacks || day?.snacks || []), added]
        // SET is the whole amount of the day; otherwise a synced total without items stays.
        const { waterMl } =
          mode === 'SET'
            ? recalculateNutritionTotals({ ...day, ...changes })
            : recalculateTotalsAfterItemChange(day || {}, changes)
        return { data: { ...changes, waterMl, ...withDeletions(day || {}, changes) } }
      })
      if ('rejected' in write) return write.rejected

      const nutrition = write.saved

      let intraStatus: any = null
      // The drink is saved by now. An error here would make the model log it again.
      try {
        // The total of a day is no progress within a session
        if (mode === 'ADD') {
          intraStatus = await getIntraWorkoutFluidStatus(
            userId,
            { date: dateUtc, nutrition },
            loggedAtDate,
            timezone
          )
        }
      } catch (e) {
        console.error('[NutritionTool] Failed to compare the drink with the fueling plan:', e)
      }

      return {
        message:
          mode === 'SET'
            ? `Set total hydration to ${volume}ml for ${date}.`
            : `Logged ${volume}ml hydration for ${date}.`,
        logged_time: {
          local_time: formatUserTime(loggedAtDate, timezone),
          assumed: !passedTime(logged_at, dateUtc, timezone)
        },
        total_water_ml: nutrition.waterMl || 0,
        intra_workout: intraStatus
      }
    }
  }),

  delete_hydration: tool({
    description:
      'Delete hydration logs for a date: one entry by item_id, or all of them. Clearing all keeps drinks with calories or macros, such as a sports drink. To remove or correct one drink, take its ID from get_nutrition_log and pass item_id.',
    inputSchema: z.object({
      date: z.string().describe('Date in ISO format (YYYY-MM-DD)'),
      item_id: z.string().optional().describe('Unique ID of the hydration entry to remove'),
      volume_ml: z
        .number()
        .finite()
        .min(0)
        .optional()
        .describe(
          'With ID, match to the nearest 10 ml or use 0 to omit. Without ID, match positive ml. Omit both to clear the day.'
        )
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ date, item_id, volume_ml }, options) => {
      const parsedDate = parseToolDateInput('date', date, { date, item_id, volume_ml })
      if ('error' in parsedDate) return parsedDate.error
      if (item_id !== undefined && !item_id.trim() && volume_ml === undefined) {
        return refuseWrite(
          refused(
            'item_id is empty. Nothing was deleted. Pass the ID of the entry to remove, or leave item_id out to clear all hydration of the day.'
          )
        )
      }
      if (
        volume_ml !== undefined &&
        (!Number.isFinite(volume_ml) || volume_ml < 0 || (!item_id && volume_ml === 0))
      ) {
        return refuseWrite(
          refused('Use a positive volume_ml or pass only item_id. Nothing was deleted.')
        )
      }

      const dateUtc = parsedDate.date
      let removedCount = 0
      let removedVolume = 0
      let separatedMessage = ''
      let keptMessage = ''

      const write = await changeNutritionDay(userId, dateUtc, options, (day) => {
        if (!day) return { message: 'No nutrition log found for this date.' }

        const meals = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
        const updates: any = {}
        removedCount = 0
        removedVolume = 0
        separatedMessage = ''

        const entries = meals.flatMap((m) => ((day[m] as any[]) || []).filter(Boolean))
        const contributionMl = (i: any) => normalizeFluidFields(i).hydrationContributionMl || 0
        const describe = (list: any[]) =>
          list.map((i) => `${i.name} ${contributionMl(i)}ml at ${i.logged_at} (${i.id})`).join(', ')
        let targets = entries.filter(isDrinkEntry)

        if (item_id) {
          const matches = entries.filter((i) => i.id === item_id)
          if (matches.length > 1) {
            const changes = separateDuplicateIds(day)
            const separated = meals.flatMap((m) => changes[m] || (day[m] as any[]) || [])
            separatedMessage = `More than one item had the ID "${item_id}". Nothing was deleted. They now have separate IDs: ${describe(separated.filter(isDrinkEntry))}.`
            return { data: changes }
          }
          targets = targets.filter((i) => i.id === item_id)
          if (targets.length === 0) {
            return {
              message: `No hydration entry has the ID "${item_id}". Use delete_nutrition_item for food and drinks logged with a meal.`
            }
          }
          const stored = contributionMl(targets[0])
          if (
            volume_ml !== undefined &&
            volume_ml !== 0 &&
            Math.round(stored / 10) !== Math.round(volume_ml / 10)
          )
            return changedEntry(`${targets[0].name || item_id} ${stored} ml`)
        } else if (!volume_ml) {
          targets = targets.filter(isClearedWithHydration)
        } else {
          targets = targets.filter((i) => Math.abs(contributionMl(i) - volume_ml) < 1)
          if (targets.length > 1) {
            return {
              message: `More than one entry has this volume. Nothing was deleted. Pass the item_id of one: ${describe(targets)}.`
            }
          }
        }

        for (const m of meals) {
          const items = (day[m] as any[]) || []
          const filtered = items.filter((i) => !targets.includes(i))
          if (filtered.length !== items.length) updates[m] = filtered
        }
        removedCount = targets.length
        removedVolume = targets.reduce((sum, i) => sum + contributionMl(i), 0)
        const keptDrinks =
          item_id || volume_ml ? [] : entries.filter((i) => isDrinkEntry(i) && holdsNutrients(i))
        const isWaterWithoutEntry =
          !keptDrinks.length ||
          (day.waterMl || 0) > Math.round(recalculateNutritionTotals(day).waterMl)

        if (
          removedCount === 0 &&
          (day.waterMl || 0) > 0 &&
          !volume_ml &&
          !item_id &&
          isWaterWithoutEntry
        ) {
          // Fallback: if no items but we have a total, just clear the total
          updates.waterMl = 0
          removedCount = 1
          removedVolume = day.waterMl || 0
        }

        keptMessage = keptDrinks.length
          ? ` Kept, because they hold calories: ${describe(keptDrinks)}. To remove one of these, pass its item_id.`
          : ''
        if (removedCount === 0) {
          return { message: `No hydration entries found to delete.${keptMessage}` }
        }

        const totals = recalculateTotalsAfterItemChange(day, updates)
        const { waterMl } =
          item_id || volume_ml ? totals : recalculateNutritionTotals({ ...day, ...updates })
        // A sports drink takes its calories and macros along
        return {
          data: {
            ...updates,
            ...(targets.some(holdsNutrients) ? totals : {}),
            waterMl,
            ...withDeletions(day, updates)
          }
        }
      })
      if ('rejected' in write) return write.rejected
      if (separatedMessage) return refused(separatedMessage)

      const nutrition = write.saved
      // A sports drink can stand for a planned meal
      await nutritionPlanService.reconcileAfterChange(userId, dateUtc, timezone)

      return {
        message:
          volume_ml || item_id
            ? `Removed ${Math.round(removedVolume)}ml hydration entry.`
            : `Cleared all hydration for ${date}.${keptMessage}`,
        total_water_ml: nutrition.waterMl
      }
    }
  }),

  delete_nutrition_item: tool({
    description:
      'Delete a specific food item from a meal or clear an entire meal. Use when user says "Remove the apple", "Delete item ID xyz", or "Clear breakfast". Clearing snacks keeps water and the meals of custom slots such as "[Sport] ...", which are stored under snacks too: delete those by item_id.',
    inputSchema: z.object({
      date: z.string().describe('Date in ISO format (YYYY-MM-DD)'),
      meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snacks']).describe('The meal category'),
      item_name: z
        .string()
        .optional()
        .describe(
          'With ID, names must match after normalizing Unicode, case, spaces, [slot] and leading articles. Without ID, use a unique case-insensitive name.'
        ),
      item_id: z
        .string()
        .optional()
        .describe('Unique ID of the item to remove. Use this when you have the ID.')
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ date, meal_type, item_name, item_id }, options) => {
      const parsedDate = parseToolDateInput('date', date, {
        date,
        meal_type,
        item_name,
        item_id
      })
      if ('error' in parsedDate) return parsedDate.error

      const selectors = [item_id, item_name].filter((value) => value !== undefined)
      if (selectors.length > 0 && !selectors.some((value) => value?.trim())) {
        return refused(
          'The given item_id or item_name is empty. Nothing was deleted. Pass the ID or name of the item to remove, or leave both out to clear the whole meal.'
        )
      }

      const dateUtc = parsedDate.date
      let updatedItems: any[] = []
      let message = ''
      let separatedMessage = ''

      const write = await changeNutritionDay(userId, dateUtc, options, (day) => {
        if (!day) return { message: 'No nutrition log found for this date.' }

        const currentItems = (day[meal_type] as any[]) || []
        const itemLabel = (item: any) => String(item?.name || item?.product_name || '')
        separatedMessage = ''

        if (item_id) {
          const matches = currentItems.filter((item: any) => item.id === item_id).length
          if (matches === 0) {
            return { message: `Could not find item with ID "${item_id}" in ${meal_type}.` }
          }
          if (matches > 1) {
            const changes = separateDuplicateIds(day)
            separatedMessage = `More than one item had the ID "${item_id}". Nothing was deleted. They now have separate IDs: ${(changes[meal_type] || currentItems).map((i: any) => `${itemLabel(i)} (${i.id})`).join(', ')}.`
            return { data: changes }
          }
          const target = currentItems.find((item) => item.id === item_id)
          const storedName = itemLabel(target)
          if (item_name?.trim() && foodName(item_name) !== foodName(storedName))
            return changedEntry(storedName || item_id)
          updatedItems = currentItems.filter((item: any) => item.id !== item_id)
          message = `Removed item with ID "${item_id}" from ${meal_type}.`
        } else if (item_name) {
          const targetName = item_name.toLowerCase()
          const isMatch = (item: any) => itemLabel(item).toLowerCase() === targetName
          updatedItems = currentItems.filter((item: any) => !isMatch(item))
          const matchCount = currentItems.length - updatedItems.length
          if (matchCount > 1) {
            // Each one needs its own ID, so that the athlete can choose.
            const withIds = currentItems.map((item: any) =>
              isMatch(item) && !item.id ? { ...item, id: crypto.randomUUID() } : item
            )
            const separated =
              separateDuplicateIds({ ...day, [meal_type]: withIds })[meal_type] || withIds
            const describe = (item: any) => {
              const loggedAt = parseDateTimeInTimezone(item.logged_at, timezone)
              const details = [
                item.quantity || (item.amount ? `${item.amount} ${item.unit || ''}`.trim() : ''),
                `${Math.round(Number(item.calories) || 0)} kcal`,
                loggedAt ? `at ${formatUserTime(loggedAt, timezone)}` : ''
              ].filter(Boolean)
              return `${itemLabel(item)}, ${details.join(', ')} (${item.id})`
            }
            const refusal = `${matchCount} items in ${meal_type} are named "${item_name}". Nothing was deleted. Ask which one, and pass its item_id: ${separated.filter(isMatch).map(describe).join('; ')}.`
            if (separated.every((item, index) => item === currentItems[index])) {
              return { message: refusal }
            }
            separatedMessage = refusal
            return { data: { [meal_type]: separated } }
          }
          if (matchCount === 0) {
            return {
              message: `Could not find item "${item_name}" in ${meal_type}. Found: ${currentItems.map((i) => itemLabel(i)).join(', ')}`
            }
          }
          message = `Removed "${item_name}" from ${meal_type}.`
        } else {
          // Clear entire meal
          updatedItems =
            meal_type === 'snacks' ? currentItems.filter((item) => !isOrdinarySnack(item)) : []
          const kept = updatedItems.map((item) => `${itemLabel(item)} (${item?.id})`).join(', ')
          if (kept && updatedItems.length === currentItems.length) {
            return {
              message: `There are no snacks to clear. Nothing was deleted. Also stored here, but not snacks: ${kept}. To remove one of these, pass its item_id.`
            }
          }
          message = kept
            ? `Cleared the snacks. Kept, because they are not snacks: ${kept}. To remove one of these, pass its item_id.`
            : `Cleared all items from ${meal_type}.`
        }

        const meals = { [meal_type]: updatedItems }
        return {
          data: {
            ...meals,
            ...recalculateTotalsAfterItemChange(day || {}, meals),
            ...withDeletions(day, meals)
          }
        }
      })
      if ('rejected' in write) return write.rejected
      if (separatedMessage) return refused(separatedMessage)

      const updatedNutrition = write.saved
      await nutritionPlanService.reconcileAfterChange(userId, dateUtc, timezone)

      try {
        await prisma.auditLog.create({
          data: {
            userId,
            action: 'DELETE_NUTRITION_ITEM',
            resourceType: 'Nutrition',
            resourceId: updatedNutrition.id,
            metadata: {
              date,
              meal_type,
              item_name,
              item_id,
              calories: updatedNutrition.calories
            }
          }
        })
      } catch (e) {
        console.error('[NutritionTool] Failed to create audit log:', e)
      }

      return {
        message,
        totals: {
          calories: updatedNutrition.calories,
          protein: Math.round(updatedNutrition.protein || 0),
          carbs: Math.round(updatedNutrition.carbs || 0),
          fat: Math.round(updatedNutrition.fat || 0),
          water_ml: updatedNutrition.waterMl
        },
        remaining_items: updatedItems
      }
    }
  }),

  patch_nutrition_items: tool({
    description:
      'Update specific properties (name, quantity, amount/unit, calories, macros, hydration, or time) of one or more existing food items. Use this for corrections instead of deleting and re-logging. A new amount or quantity in the same unit scales the calories, macros and fluid you leave out; in another unit, pass the new values as well. You MUST provide the item_id for each update.',
    inputSchema: z.object({
      date: z.string().describe('Date in ISO format (YYYY-MM-DD)'),
      meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snacks']).describe('The meal category'),
      updates: z.array(
        z.object({
          item_id: z.string().describe('The unique ID of the item to update'),
          replaced: z
            .boolean()
            .optional()
            .describe(
              'True when the item now is another food or drink, not a correction of the same one. Then pass its name, portion, calories and macros, and water_ml if it is a drink.'
            ),
          name: z.string().optional(),
          quantity: z
            .string()
            .optional()
            .describe('Updated quantity text such as "150g" or "2 cups"'),
          amount: z.number().optional().describe('Updated numeric amount such as 150'),
          unit: z.string().optional().describe('Updated unit such as "g", "ml", or "cup"'),
          calories: z.number().optional(),
          protein: z.number().optional(),
          carbs: z.number().optional(),
          fat: z.number().optional(),
          fiber: z.number().optional(),
          sugar: z.number().optional(),
          water_ml: z.number().optional().describe('Updated fluid volume in ml for drinks'),
          logged_at: z
            .string()
            .optional()
            .describe('New timestamp or time string (HH:mm) for the item')
        })
      )
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ date, meal_type, updates }, options) => {
      const parsedDate = parseToolDateInput('date', date, { date, meal_type, updates })
      if ('error' in parsedDate) return parsedDate.error

      const dateUtc = parsedDate.date
      const unreadable = updates.find(
        ({ logged_at }) => logged_at && !passedTime(logged_at, dateUtc, timezone)
      )
      if (unreadable) {
        return refuseWrite({
          error: `"${unreadable.logged_at}" is not a time. Nothing was saved. Use 24-hour HH:mm.`
        })
      }
      if (updates.some(isEmptyPortion)) return refuseWrite({ error: EMPTY_PORTION_MESSAGE })
      if (updates.some(hasNegativeValue)) return refuseWrite({ error: NEGATIVE_VALUE_MESSAGE })

      const isEmptyEdit = ({ item_id, replaced, name, logged_at, ...fields }: any) =>
        !name && !logged_at && Object.values(fields).every((value) => value === undefined)
      if (updates.some(isEmptyEdit)) {
        return refuseWrite({
          error:
            'An update names no new value. Nothing was saved. Pass the changed fields with each item_id.'
        })
      }

      let updatedCount = 0
      let separatedMessage = ''

      const write = await changeNutritionDay(userId, dateUtc, options, (day, checkFood) => {
        if (!day) return { message: 'No nutrition log found for this date.' }

        const currentItems = (day[meal_type] as any[]) || []
        const updatedItems = [...currentItems]
        updatedCount = 0
        separatedMessage = ''

        const ambiguous = updates.find(
          (update) => currentItems.filter((i) => i.id === update.item_id).length > 1
        )
        if (ambiguous) {
          const changes = separateDuplicateIds(day)
          separatedMessage = `More than one item had the ID "${ambiguous.item_id}". Nothing was updated. They now have separate IDs: ${(changes[meal_type] || currentItems).map((i: any) => `${i.name} (${i.id})`).join(', ')}.`
          return { data: changes }
        }

        const missing = updates.filter(
          (update) => !currentItems.some((i) => i.id === update.item_id)
        )
        if (missing.length > 0) {
          return {
            message: `No item in ${meal_type} has the ID ${missing.map(({ item_id }) => `"${item_id}"`).join(' or ')}. Nothing was updated. The items there now: ${currentItems.map((i) => `${i.name || i.product_name} (${i.id})`).join(', ') || 'none'}.`
          }
        }

        for (const { item_id, logged_at, replaced, ...fields } of updates) {
          const index = updatedItems.findIndex((i) => i.id === item_id)

          const edit: Record<string, any> = Object.fromEntries(
            Object.entries(fields).filter(([, value]) => value !== undefined)
          )
          if (!edit.name) delete edit.name
          // A custom slot exists only as this prefix. Naming another slot moves the item.
          const slot = /^\[[^\]]+\]\s*/.exec(String(updatedItems[index].name || ''))?.[0]
          if (slot && edit.name && !/^\s*\[/.test(edit.name)) edit.name = `${slot}${edit.name}`
          if (logged_at) edit.logged_at = toLoggedInstant(logged_at, date, dateUtc, timezone)

          const edited = applyItemEdit(updatedItems[index], edit, { replaced, exact: true })
          checkFood(edited, currentItems[index])
          updatedItems[index] = edited
          updatedCount++
        }

        if (updatedCount === 0) return { message: 'No updates were given.' }

        const meals = { [meal_type]: updatedItems }
        return { data: { ...meals, ...recalculateTotalsAfterItemChange(day || {}, meals) } }
      })
      if ('rejected' in write) return write.rejected
      if (separatedMessage) return refused(separatedMessage)

      const updatedNutrition = write.saved
      await nutritionPlanService.reconcileAfterChange(userId, dateUtc, timezone)

      try {
        await prisma.auditLog.create({
          data: {
            userId,
            action: 'UPDATE_NUTRITION_ITEMS',
            resourceType: 'Nutrition',
            resourceId: updatedNutrition.id,
            metadata: {
              date,
              meal_type,
              updatedCount
            }
          }
        })
      } catch (e) {
        console.error('[NutritionTool] Failed to create audit log:', e)
      }

      return {
        message: `Successfully updated ${updatedCount} item(s) in ${meal_type}.`,
        totals: {
          calories: updatedNutrition.calories,
          protein: Math.round(updatedNutrition.protein || 0),
          carbs: Math.round(updatedNutrition.carbs || 0),
          fat: Math.round(updatedNutrition.fat || 0),
          water_ml: updatedNutrition.waterMl
        }
      }
    }
  }),

  get_fueling_recommendations: tool({
    description: 'Get the calculated fueling plan for a specific date.',
    inputSchema: z.object({
      date: z.string().optional().describe('Date in ISO format (YYYY-MM-DD). Defaults to today.')
    }),
    execute: async ({ date }) => {
      const parsedDate = parseOptionalToolDateInput('date', date, { date }, timezone)
      if ('error' in parsedDate) return parsedDate.error

      const dateUtc = parsedDate.date

      const stored = await nutritionRepository.getByDate(userId, dateUtc)
      let fuelingPlan = stored?.fuelingPlan as Record<string, any> | null | undefined

      // Most days ahead have no stored plan, and nothing would store one later.
      if (!fuelingPlan?.windows?.length) {
        const live = (await nutritionPlanService.getLivePlan(userId, dateUtc)) as any
        fuelingPlan = live ?? fuelingPlan
        if (live?.windows?.length) {
          const mealPlan = await nutritionPlanService.findPlanForDate(userId, dateUtc)
          fuelingPlan = {
            ...fuelingPlan,
            windows: nutritionPlanService.markSavedMeals(live.windows, mealPlan?.meals ?? [])
          }
        }
      }

      if (!fuelingPlan) {
        return {
          status: 'NO_PLAN',
          message: 'The fueling plan of this date could not be calculated.'
        }
      }

      // The same targets as the nutrition page, locked ones included
      const day = applyPlanTargets<any>(stored ?? {}, fuelingPlan)
      fuelingPlan = day.fuelingPlan as Record<string, any>
      const totals = fuelingPlan.dailyTotals
      const storedWindows = fuelingPlan.windows
      const markMeal =
        Array.isArray(storedWindows) && storedWindows.some((window: any) => window.lockedMeal)
          ? await loadMealMarker(userId)
          : <T>(meal: T) => meal

      return {
        status: 'FOUND',
        plan: {
          ...fuelingPlan,
          windows: Array.isArray(fuelingPlan.windows)
            ? fuelingPlan.windows.map((window: any) => {
                const start = parseDateTimeInTimezone(window.startTime, timezone)
                const end = parseDateTimeInTimezone(window.endTime, timezone)

                return {
                  ...window,
                  ...(window.lockedMeal && { lockedMeal: markMeal(window.lockedMeal) }),
                  startTime: start ? formatUserTime(start, timezone) : window.startTime,
                  endTime: end ? formatUserTime(end, timezone) : window.endTime,
                  startDate: start ? formatUserDate(start, timezone) : undefined,
                  endDate: end ? formatUserDate(end, timezone) : undefined,
                  startTimeUtc: window.startTime,
                  endTimeUtc: window.endTime
                }
              })
            : []
        },
        daily_targets: {
          calories: day.caloriesGoal ?? totals?.calories,
          carbs: day.carbsGoal ?? totals?.carbs,
          protein: day.proteinGoal ?? totals?.protein,
          fat: day.fatGoal ?? totals?.fat
        }
      }
    }
  }),

  get_metabolic_strategy: tool({
    description:
      'Analyze the users metabolic strategy for the next 7 days, including fueling states (Performance, Steady, Eco), hydration debt, and key fueling challenges. Use this when the user asks about their upcoming week, how to prepare for a big race, or why they feel fatigued.',
    inputSchema: z.object({
      days_ahead: z.number().default(7).describe('Number of days to analyze (default 7, max 14)')
    }),
    execute: async ({ days_ahead }) => {
      const days = Math.min(14, Math.max(1, days_ahead))
      const today = getUserLocalDate(timezone)
      const [settings, user] = await Promise.all([
        getUserNutritionSettings(userId),
        prisma.user.findUnique({
          where: { id: userId },
          select: {
            weight: true,
            weightSourceMode: true,
            ftp: true,
            dashboardSettings: true,
            sportSettings: { select: FUELING_SPORT_SETTINGS_SELECT }
          }
        })
      ])
      const weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value || null

      const endDate = new Date(today)
      endDate.setUTCDate(today.getUTCDate() + days - 1)
      const waveStartDate = new Date(today)
      waveStartDate.setUTCDate(today.getUTCDate() - 3)

      const sharedPreloaded = {
        timezone,
        settings,
        user
      }

      const [plansByDate, { currentHydrationDebtMl }] = await Promise.all([
        metabolicService.calculateFuelingPlansForRange(userId, today, endDate, {
          persist: false,
          preloaded: sharedPreloaded
        }),
        metabolicService.getWaveRange(userId, waveStartDate, today, sharedPreloaded)
      ])

      const strategy = []
      for (let i = 0; i < days; i++) {
        const date = new Date(today)
        date.setUTCDate(today.getUTCDate() + i)
        const dateKey = formatDateUTC(date)

        const dayPlan = plansByDate.get(dateKey)
        const plan = dayPlan?.plan as any
        if (!plan?.dailyTotals) continue
        const totals = plan.dailyTotals

        // Carbohydrate moved here for a big day ahead does not make this a hard day
        const state = totals.fuelState || 1

        strategy.push({
          date: dateKey,
          state: state === 3 ? 'Performance' : state === 2 ? 'Steady' : 'Eco',
          carbsTarget: Math.round(totals.carbs),
          isRest: !plan.windows.some((w: any) => w.type !== 'DAILY_BASE'),
          notes: plan.notes
        })
      }

      return {
        strategy,
        hydration_debt_ml: Math.round(currentHydrationDebtMl),
        user_weight_kg: weight,
        current_date: formatDateUTC(today),
        settings: {
          carb_max: settings.currentCarbMax,
          sweat_rate: settings.sweatRate
        }
      }
    }
  }),

  get_daily_fueling_status: tool({
    description:
      'Get detailed fueling status (fuel tank level, energy timeline metrics) for a specific date. Use this to answer questions like "How is my fueling today?", "Will I function well for my workout?", or "Do I have enough energy?".',
    inputSchema: z.object({
      date: z.string().optional().describe('Date in ISO format (YYYY-MM-DD). Defaults to today.')
    }),
    execute: async ({ date }) => {
      const parsedDate = parseOptionalToolDateInput('date', date, { date }, timezone)
      if ('error' in parsedDate) return parsedDate.error

      const dateUtc = parsedDate.date

      const queryDateStr = formatDateUTC(dateUtc, 'yyyy-MM-dd')
      const todayStr = formatDateUTC(getUserLocalDate(timezone), 'yyyy-MM-dd')
      const isToday = queryDateStr === todayStr

      // The tank is read now for today, and at the end of any other day. A day ahead is simulated
      // with the real clock: at its own end its planned meals would count as passed.
      const now = new Date()
      const observedAt = isToday ? now : getEndOfLocalDateUTC(timezone, queryDateStr)
      const simulationNow = queryDateStr > todayStr ? now : observedAt

      // Use canonical chain + timeline path to keep AI tool output aligned with UI/API.
      const preloadedWindow = await metabolicService.preloadMetabolicStateWindow(
        userId,
        dateUtc,
        undefined,
        simulationNow
      )
      const metabolicState = await metabolicService.getMetabolicStateForDate(
        userId,
        dateUtc,
        0,
        preloadedWindow
      )
      const timelineResult = await metabolicService.getDailyTimeline(
        userId,
        dateUtc,
        metabolicState.startingGlycogen,
        metabolicState.startingFluid,
        simulationNow,
        preloadedWindow,
        observedAt
      )
      const glycogenState = timelineResult.liveStatus
      const energyTimeline = timelineResult.points
      const nutrition = timelineResult.dayNutrition

      // The same targets as the nutrition page. Most days ahead have no stored plan.
      let plan: any = nutrition?.fuelingPlan
      if (!plan?.windows?.length) {
        plan = (await nutritionPlanService.getLivePlan(userId, dateUtc)) ?? plan
      }
      const goals = applyPlanTargets<any>(nutrition ?? {}, plan)
      const target = (value: number | null | undefined) =>
        value == null ? null : Math.round(value)

      // 4. Summarize
      const minLevel =
        energyTimeline.length > 0 ? Math.min(...energyTimeline.map((p) => p.level)) : null
      const minPoint = energyTimeline.find((p) => p.level === minLevel)

      const criticalPeriods: Array<{ from: string; to: string }> = []
      let isCritical = false
      for (const point of energyTimeline) {
        const wasCritical = isCritical
        isCritical = classifyGlycogenPercentage(point.level).state === 3
        if (!isCritical) continue
        if (wasCritical) criticalPeriods.at(-1)!.to = point.time
        else criticalPeriods.push({ from: point.time, to: point.time })
      }
      const criticalTimeRange =
        criticalPeriods.map(({ from, to }) => `${from} - ${to}`).join(', ') || 'None'

      // By session, not by title: two activities can share a name
      const workoutsOnDay = timelineResult.dayWorkouts.filter(
        (w: any) => !hasNoDuration(w) && resolveWorkoutDurationMin(w) > 0
      ).length

      return {
        date: queryDateStr,
        is_today: isToday,
        fuel_tank: {
          level: glycogenState.percentage,
          status:
            glycogenState.state === 1
              ? 'Optimal'
              : glycogenState.state === 2
                ? 'Moderate'
                : 'Critical',
          advice: glycogenState.advice,
          breakdown: {
            baseline: glycogenState.breakdown.midnightBaseline,
            replenished: glycogenState.breakdown.replenishment.value,
            replenished_by_assumed_meals_not_logged:
              glycogenState.breakdown.replenishment.notLogged,
            depleted_by_exercise: glycogenState.breakdown.depletion.reduce(
              (acc, curr) => acc + curr.value,
              0
            )
          }
        },
        energy_timeline: {
          minimum_level: minLevel,
          minimum_time: minPoint?.time,
          critical_drop_periods: minPoint ? criticalTimeRange : null,
          summary: minPoint
            ? `Energy drops to a minimum of ${minLevel}% at ${minPoint.time}.`
            : null
        },
        nutrition_summary: {
          calories: {
            logged: roundedIntake(nutrition, 'calories'),
            target: target(goals.caloriesGoal)
          },
          carbs: {
            logged: roundedIntake(nutrition, 'carbs'),
            target: target(goals.carbsGoal)
          }
        },
        workouts_on_day: workoutsOnDay
      }
    }
  }),

  get_meal_recommendations: tool({
    description:
      'Get tailored meal recommendations for a specific window (PRE_WORKOUT, POST_WORKOUT, etc.) based on metabolic needs. Returns multiple options from the catalog or AI-generated. When the result has a date, the window is planned with that day: lock the meal on it.',
    inputSchema: z.object({
      date: z.string().describe('Date in ISO format (YYYY-MM-DD)'),
      window_type: z
        .enum(['PRE_WORKOUT', 'INTRA_WORKOUT', 'POST_WORKOUT', 'DAILY_BASE'])
        .optional()
        .describe(
          'Specific window type to get recommendations for. When the day has several of this type, the current or next one is used.'
        ),
      window_key: z
        .string()
        .optional()
        .describe(
          'One exact window, for a day with several of a type, such as PRE_WORKOUT#2 for the second workout or DAILY_BASE:lunch.'
        )
    }),
    execute: async ({ date, window_type, window_key }) => {
      const parsedDate = parseToolDateInput('date', date, { date, window_type, window_key })
      if ('error' in parsedDate) return parsedDate.error

      const targetDate = new Date(parsedDate.date)
      targetDate.setUTCHours(12, 0, 0, 0)
      const result = (await mealRecommendationService.getRecommendations(userId, targetDate, {
        scope: 'MEAL',
        windowType: window_key || window_type
      })) as any
      if (result && typeof result === 'object') {
        const { recommendations: _duplicate, options, ...rest } = result
        return {
          ...rest,
          ...(Array.isArray(options)
            ? { options: options.slice(0, 5), has_more: options.length > 5 }
            : {})
        }
      }
      return result
    }
  }),

  lock_meal_to_plan: tool({
    // An unusable meal is refused right away, so that the athlete is not asked about it.
    needsApproval: async (input) =>
      aiSettings.aiRequireToolApproval && (!input || isUsablePlanMeal(input.meal)),
    description:
      "Lock a specific meal option into the user's nutrition plan for a metabolic window.",
    inputSchema: z.object({
      date: z.string().describe('Date in ISO format (YYYY-MM-DD)'),
      window_type: z
        .string()
        .describe(
          'The windowKey from get_meal_recommendations (e.g. PRE_WORKOUT#2), or the window type. For a daily meal name its slot, e.g. DAILY_BASE:lunch.'
        ),
      meal: z.any().describe('The meal object to lock (from get_meal_recommendations)'),
      planned_workout_ids: z
        .array(z.string())
        .optional()
        .describe(
          'The plannedWorkoutIds from get_meal_recommendations, when it has them. The meal then stays with that workout.'
        )
    }),
    execute: async ({ date, window_type, meal, planned_workout_ids }, options) => {
      const parsedDate = parseToolDateInput('date', date, { date, window_type, meal })
      if ('error' in parsedDate) return parsedDate.error
      if (!isUsablePlanMeal(meal)) return refuseWrite({ error: UNUSABLE_MEAL_MESSAGE })

      const targetDate = new Date(parsedDate.date)
      targetDate.setUTCHours(12, 0, 0, 0)

      try {
        const context = chatContext(options)
        const plannedWorkoutIds = planned_workout_ids?.length
          ? planned_workout_ids
          : context?.plannedWorkoutIds
        const refuseIfChanged = context?.refuseIfChanged
        const origin: [
          slotName?: undefined,
          options?: Parameters<typeof nutritionPlanService.lockMeal>[5]
        ] =
          plannedWorkoutIds || refuseIfChanged
            ? [undefined, { plannedWorkoutIds, refuseIfChanged }]
            : []
        const result = await nutritionPlanService.lockMeal(
          userId,
          targetDate,
          window_type,
          meal,
          ...origin
        )
        return { success: true, planMeal: result }
      } catch (error: any) {
        // A thrown error would end an approved turn without the reason.
        if (error?.statusCode !== 400 && error?.statusCode !== 409) throw error
        return refuseWrite({ error: error.message })
      }
    }
  }),

  create_nutrition_plan: tool({
    description:
      'Generate or refresh the nutrition plan for a date range using catalog-first planned meals.',
    inputSchema: z.object({
      start_date: z.string().describe('Start date in ISO format (YYYY-MM-DD)'),
      end_date: z.string().describe('End date in ISO format (YYYY-MM-DD)')
    }),
    execute: async ({ start_date, end_date }) => {
      const startParsed = parseToolDateInput('start_date', start_date, { start_date, end_date })
      if ('error' in startParsed) return startParsed.error
      const endParsed = parseToolDateInput('end_date', end_date, { start_date, end_date })
      if ('error' in endParsed) return endParsed.error

      try {
        const result = await nutritionPlanService.generateDraftPlan(
          userId,
          startParsed.date,
          endParsed.date
        )
        return { success: true, plan: result }
      } catch (error: any) {
        if (error?.statusCode !== 400) throw error
        return refuseWrite({ error: error.message })
      }
    }
  }),

  show_nutrition_plan: tool({
    description:
      'Show the nutrition plan and selected meals for a date range, including target-only gaps.',
    inputSchema: z.object({
      start_date: z.string().describe('Start date in ISO format (YYYY-MM-DD)'),
      end_date: z.string().describe('End date in ISO format (YYYY-MM-DD)')
    }),
    execute: async ({ start_date, end_date }) => {
      const range = parseToolDateRange(start_date, end_date)
      if ('error' in range) return range.error

      const plan = await nutritionPlanService.getPlanForRange(userId, range.start!, range.end!)
      return { success: true, plan }
    }
  }),

  swap_planned_meal: tool({
    description:
      'Replace an existing planned meal with a new meal object while keeping the same window.',
    inputSchema: z.object({
      meal_id: z.string().describe('The NutritionPlanMeal id to replace'),
      meal: z.any().describe('The replacement meal object'),
      current_title: CURRENT_TITLE,
      current_status: CURRENT_STATUS
    }),
    execute: async ({ meal_id, meal, current_title, current_status }) => {
      if (!isUsablePlanMeal(meal)) return refuseWrite({ error: UNUSABLE_MEAL_MESSAGE })
      const result = await nutritionPlanService.updatePlanMealStatus(userId, meal_id, 'replace', {
        meal,
        mealTitle: current_title,
        mealStatus: current_status
      })
      return { success: true, result }
    }
  }),

  complete_planned_meal: tool({
    description:
      'Mark a planned meal as done, skipped, or unlocked when the plan needs explicit execution state updates.',
    inputSchema: z.object({
      meal_id: z.string().describe('The NutritionPlanMeal id to update'),
      action: z.enum(['complete', 'skip', 'unlock']).describe('The state transition to apply'),
      current_title: CURRENT_TITLE,
      current_status: CURRENT_STATUS
    }),
    execute: async ({ meal_id, action, current_title, current_status }) => {
      const result = await nutritionPlanService.updatePlanMealStatus(userId, meal_id, action, {
        mealTitle: current_title,
        mealStatus: current_status
      })
      return { success: true, result }
    }
  }),

  export_grocery_list: tool({
    description:
      'Return an aggregated grocery list from planned meals for the selected date range. `quantity` is the sum of the numeric amounts; `writtenQuantities` lists amounts written as words, which are needed in addition.',
    inputSchema: z.object({
      start_date: z.string().describe('Start date in ISO format (YYYY-MM-DD)'),
      end_date: z.string().describe('End date in ISO format (YYYY-MM-DD)')
    }),
    execute: async ({ start_date, end_date }) => {
      const range = parseToolDateRange(start_date, end_date)
      if ('error' in range) return range.error

      const grocery = await nutritionPlanService.getGroceryList(userId, range.start!, range.end!)
      return {
        success: true,
        grocery,
        ...(grocery.excludedMeals.length > 0 && {
          warning:
            'The meals in excludedMeals name a food the user excludes (an allergy, an intolerance or a diet), so their ingredients are not in the list. Tell the user which meals these are, do not add their ingredients, and offer to replace them with swap_planned_meal.'
        })
      }
    }
  }),

  search_food_database: tool({
    description:
      'Search the branded and generic food database by keyword for nutritional values (per 100g and for default/custom portion sizes). Use this when looking up specific foods, ingredients, or brand items.',
    inputSchema: z.object({
      query: z.string().describe('Search query keyword (e.g., "Oats", "Nutella", "Greek Yogurt")'),
      limit: z
        .number()
        .optional()
        .default(10)
        .describe('Maximum number of items to return (default 10)'),
      serving_g: z
        .number()
        .optional()
        .describe('Optional portion size in grams to calculate exact macro totals')
    }),
    execute: async ({ query, limit, serving_g }) => {
      if (serving_g !== undefined && !(serving_g > 0)) {
        return { success: false, error: 'serving_g must be greater than zero.' }
      }
      const items = await nutritionDatabaseService.searchFoodDatabase(query, limit)

      const processedItems = items.map((item) => {
        const portionGram = serving_g || item.serving_size_g || 100
        const known = item.has_nutrition_data !== false
        const calculated = known ? calculatePortionNutrients(item, portionGram) : null

        return {
          name: item.name,
          brand: item.brand,
          barcode: item.barcode,
          categories: item.categories,
          serving_description:
            serving_g === undefined && item.serving_description
              ? item.serving_description
              : `${portionGram}g`,
          has_nutrition_data: known,
          nutrients_per_100g: known ? item.nutrients_per_100g : null,
          calculated_portion: calculated,
          external_key: item.external_key,
          ...(known ? {} : { note: UNKNOWN_NUTRITION_MESSAGE })
        }
      })

      const allUnknown =
        processedItems.length > 0 && processedItems.every((item) => !item.has_nutrition_data)

      return {
        success: !allUnknown,
        query,
        count: processedItems.length,
        items: processedItems,
        ...(allUnknown ? { error: UNKNOWN_NUTRITION_MESSAGE } : {})
      }
    }
  }),

  lookup_food_barcode: tool({
    description:
      'Look up a food product by UPC/EAN barcode to get exact nutritional content, serving sizes, and calculated portion values.',
    inputSchema: z.object({
      barcode: z.string().describe('UPC/EAN barcode digits'),
      serving_g: z
        .number()
        .optional()
        .describe('Optional portion size in grams to calculate exact macro totals')
    }),
    execute: async ({ barcode, serving_g }) => {
      if (serving_g !== undefined && !(serving_g > 0)) {
        return { success: false, error: 'serving_g must be greater than zero.' }
      }
      const item = await nutritionDatabaseService.lookupFoodBarcode(barcode)

      if (!item) {
        return {
          success: false,
          error: `No food item found for barcode "${barcode}"`
        }
      }

      const portionGram = serving_g || item.serving_size_g || 100
      const known = item.has_nutrition_data !== false
      const calculated = known ? calculatePortionNutrients(item, portionGram) : null

      return {
        success: known,
        ...(known ? {} : { error: UNKNOWN_NUTRITION_MESSAGE }),
        item: {
          name: item.name,
          brand: item.brand,
          barcode: item.barcode,
          categories: item.categories,
          serving_description:
            serving_g === undefined && item.serving_description
              ? item.serving_description
              : `${portionGram}g`,
          has_nutrition_data: known,
          nutrients_per_100g: known ? item.nutrients_per_100g : null,
          calculated_portion: calculated,
          ingredients_text: item.ingredients_text,
          external_key: item.external_key
        }
      }
    }
  })
})

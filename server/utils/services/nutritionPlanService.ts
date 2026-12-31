import { isDeepStrictEqual } from 'node:util'
import { createError } from 'h3'
import { loadMealMarker } from '../nutrition/excluded-meals'
import { prisma } from '../db'
import {
  getTimestampDateKey,
  getUserTimezone,
  parseDateTimeInTimezone,
  getUserLocalDate
} from '../date'
import { eatingDateKey, loggedAtOnDay } from '../nutrition/eating-day'
import { withStatedAmounts } from '../nutrition/totals'
import {
  carbsLoggedFor,
  carbsTickedOff,
  foodOfPlannedMeal,
  isCarbTargetCovered,
  isPlannedMealEaten,
  openShareOfPlannedMeal,
  tickedOffBefore,
  withEarlierFood
} from '../nutrition/logged-window'
import { mealIngredientQuantity, mealShare, parseQuantity } from '../../../shared/meal-share'
import {
  dailyBaseWindowKey,
  isUntouchedGeneratedMeal,
  mealBelongsToWindow,
  mealMatchesWindowSession,
  mealOfWindow,
  resolveWindowKey,
  windowWorkoutIds
} from '../../../shared/window-keys'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { bodyMetricResolver } from './bodyMetricResolver'
import { metabolicService } from './metabolicService'
import {
  athleteWeight,
  exceedsCarbTarget,
  isTemplateAllowed,
  mealRecommendationService
} from './mealRecommendationService'
import { dietaryConstraintValues, mealNamesExcludedFood } from '../nutrition/dietary-constraints'

type WindowAssignment = {
  windowType: string
  /** Stable per-day identity, e.g. `PRE_WORKOUT#2`. Falls back to the window type when absent. */
  windowKey?: string
  slotName?: string
  label?: string
  targetCarbs?: number
  targetProtein?: number
  targetKcal?: number
  /** The sessions of the window that the athlete saw. Its key alone can pass to another session. */
  plannedWorkoutIds?: string[]
}

/** A saved meal as the athlete saw it. */
type SeenMeal = {
  id: string
  title?: string | null
  status?: string | null
  /** `savedAt` of its `mealJson`, null for none. Older clients do not send it. */
  savedAt?: string | null
}

type PlanMealAction = 'complete' | 'skip' | 'unlock' | 'replace'

type MealPicker = ((window: any, targetContext?: any) => Promise<any[]>) & {
  /** Whether a meal that was picked earlier would not be picked for this window now. */
  excludes: (mealJson: any, window: any) => boolean
}

/** The longest range that one draft can cover. */
const MAX_DRAFT_DAYS = 31

const WRITE_ATTEMPTS = 3

const TARGET_KEYS = ['targetCarbs', 'targetProtein', 'targetKcal'] as const

function toFiniteNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Stored days are UTC midnights, whatever the time zone of the server. */
function toDayStartUtc(date: Date | string) {
  const parsed =
    typeof date === 'string'
      ? new Date(`${date.slice(0, 10)}T00:00:00.000Z`)
      : new Date(new Date(date).setUTCHours(0, 0, 0, 0))
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date for lockMeal: ${String(date)}`)
  }
  return parsed
}

function toDayEndUtc(date: Date | string) {
  return new Date(toDayStartUtc(date).setUTCHours(23, 59, 59, 999))
}

function addUtcDays(day: Date, days: number) {
  const result = new Date(day)
  result.setUTCDate(day.getUTCDate() + days)
  return result
}

function toDateKey(value: unknown) {
  if (!value) return ''
  if (typeof value === 'string') return value.slice(0, 10)
  const parsed = new Date(value as any)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toISOString().slice(0, 10)
}

function normalizeIngredientName(value: unknown) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
}

function toUpperList(value: unknown) {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim().toUpperCase())
    .filter(Boolean)
}

/** Whether a conditional write found the row changed, gone, or its key taken. */
const isWriteConflict = (error: any) => error?.code === 'P2025' || error?.code === 'P2002'

/** Changes a saved meal only if it is still as it was read. Returns whether it did. */
async function updateMealIfUnchanged(meal: any, data: any) {
  try {
    const updated = await prisma.nutritionPlanMeal.update({
      where: { id: meal.id, updatedAt: meal.updatedAt },
      data
    })
    Object.assign(meal, data, updated)
    return true
  } catch (error) {
    if (isWriteConflict(error)) return false
    throw error
  }
}

async function deleteMealIfUnchanged(meal: any) {
  try {
    await prisma.nutritionPlanMeal.delete({ where: { id: meal.id, updatedAt: meal.updatedAt } })
    return true
  } catch (error) {
    if (isWriteConflict(error)) return false
    throw error
  }
}

const mealChangedError = () =>
  createError({
    statusCode: 409,
    message: 'This nutrition entry was updated elsewhere. Please refresh and try again.'
  })

/**
 * When the athlete chose this food, which tells it from another portion under the same title. Unlike
 * `updatedAt`, it stays the same when only the target, the time or the status changes.
 */
const savedAtOf = (meal: any): string | null => meal?.mealJson?.savedAt ?? null

/**
 * Whether this meal can give way to the one the athlete chooses now: it is one they saw, unchanged,
 * or one that nobody has chosen or eaten.
 */
function isMealAsSeen(meal: any, seenMeals: SeenMeal[]) {
  const statusOf = (value: any) => String(value?.status || 'PLANNED').toUpperCase()
  if (!meal || isUntouchedGeneratedMeal(meal)) return true
  if (['SKIPPED', 'REPLACED'].includes(statusOf(meal))) return true
  return seenMeals.some(
    (seen) =>
      seen.id === meal.id &&
      statusOf(seen) === statusOf(meal) &&
      String(seen.title || '') === String(meal.mealJson?.title || '') &&
      (seen.savedAt === undefined || seen.savedAt === savedAtOf(meal))
  )
}

/** The window of these sessions under this key, or under the one it has now. */
export function windowOfSessions(windows: any[], key: string, sessionIds: string[]) {
  const type = key.split(/[#:]/)[0]
  const own = windows.filter((window) => {
    if (window.type !== type) return false
    const ids = windowWorkoutIds(window)
    // Windows of older plans do not name their sessions.
    if (ids.length === 0) return resolveWindowKey(window) === key
    return ids.some((id) => sessionIds.includes(id))
  })
  return own.find((window) => resolveWindowKey(window) === key) ?? own[0]
}

const findDayWindow = (windows: any[], key: string) =>
  windows.find((window) => resolveWindowKey(window) === key) ||
  // A bare type addresses the first window of that type, but no meal slot in particular.
  windows.find((window) => window.type === key && key !== 'DAILY_BASE')

const generatedMealJson = (option: any) => ({
  ...option,
  autoGenerated: true,
  generatedFrom: 'catalog'
})

const hasSameTargets = (a: any, b: any) =>
  ['carbs', 'protein', 'kcal'].every((key) => Number(a?.[key] || 0) === Number(b?.[key] || 0))

const hasSameSessions = (a: any, b: any) =>
  windowWorkoutIds(a).join() === windowWorkoutIds(b).join()

const isWindowOver = (window: any) =>
  new Date(window.endTime || window.startTime).getTime() <= Date.now()

const daySummaryOf = (date: string, fuelingPlan: any) => ({
  date,
  fuelingPlan,
  targets: {
    carbs: fuelingPlan?.dailyTotals?.carbs || 0,
    protein: fuelingPlan?.dailyTotals?.protein || 0,
    fat: fuelingPlan?.dailyTotals?.fat || 0,
    calories: fuelingPlan?.dailyTotals?.calories || 0
  }
})

const WINDOW_TARGETS = {
  carbs: 'targetCarbs',
  protein: 'targetProtein',
  fat: 'targetFat',
  calories: 'targetKcal'
} as const

/** The totals of a day after windows moved to it from the day before or after, or away from it. */
function shiftTotals(totals: any, arrived: any[], left: any[]) {
  if (!totals || (!arrived.length && !left.length)) return totals
  const shifted = { ...totals }
  for (const [key, field] of Object.entries(WINDOW_TARGETS)) {
    // Zero stands for "no target known".
    if (!(Number(totals[key]) > 0)) continue
    const sum = (windows: any[]) =>
      windows.reduce((total, window) => total + toFiniteNumber(window[field]), 0)
    shifted[key] = Math.max(0, Number(totals[key]) + sum(arrived) - sum(left))
  }
  return shifted
}

/** A window with the targets that are left after `eaten` grams of carbohydrate. */
function withOpenTargets(window: any, eaten: number) {
  const target = toFiniteNumber(window.targetCarbs)
  if (!(eaten > 0) || target <= 0) return window
  const share = Math.max(0, target - eaten) / target
  return {
    ...window,
    targetCarbs: Math.round(target * share),
    targetProtein: Math.round(toFiniteNumber(window.targetProtein) * share),
    targetKcal: Math.round(toFiniteNumber(window.targetKcal) * share)
  }
}

/** What a drafted meal keeps about the food that was eaten before it was picked. */
const eatenEarlier = (mealJson: any) => ({
  ...withEarlierFood(mealJson, []),
  ...(mealJson?.earlierCarbs && { earlierCarbs: mealJson.earlierCarbs })
})

const isWorkoutMeal = (meal: any) => !String(meal.windowType).startsWith('DAILY_BASE')

const summaryDaysOf = (summaryJson: any): any[] =>
  Array.isArray(summaryJson?.days) ? summaryJson.days : []

export const nutritionPlanService = {
  toDailyBaseWindowKey(slotName?: string) {
    // Legacy windows carry no windowKey, so their key is re-derived here. It has to be derived the
    // same way the generator derives it - divergent slugifier copies silently unlinked stored
    // meals once already, so the canonical implementation lives in shared/window-keys.
    return dailyBaseWindowKey(slotName)
  },

  sanitizeMealTitle(value: unknown) {
    const raw = typeof value === 'string' ? value.trim() : ''
    if (!raw) return ''
    return raw.replace(/^(?:\s*(?:option\s*\d+|daily\s*base)\s*[:\-–]\s*)+/i, '').trim()
  },

  /**
   * Persistence key for a window.
   *
   * A day can hold several windows of the same type (two sessions produce two PRE_WORKOUT
   * windows), so the type alone cannot identify one. The day builder stamps each window with a
   * `windowKey`; anything older falls back to the bare type, which addresses the first window of
   * that type.
   */
  normalizeWindowType(windowType: string, slotName?: string, label?: string, windowKey?: string) {
    if (windowKey) return windowKey
    if (windowType !== 'DAILY_BASE') return windowType
    return this.toDailyBaseWindowKey(slotName || label)
  },

  resolveWindowKey(window: any) {
    return resolveWindowKey(window)
  },

  getWeekStartUtc(date: Date | string) {
    const day = toDayStartUtc(date)
    const daysSinceMonday = (day.getUTCDay() + 6) % 7
    return addUtcDays(day, -daysSinceMonday)
  },

  getWeekEndUtc(date: Date | string) {
    return toDayEndUtc(addUtcDays(this.getWeekStartUtc(date), 6))
  },

  async findPlanForDate(userId: string, date: Date | string) {
    const dayStartUtc = toDayStartUtc(date)
    return prisma.nutritionPlan.findFirst({
      where: {
        userId,
        startDate: { lte: dayStartUtc },
        endDate: { gte: dayStartUtc }
      },
      include: {
        meals: {
          where: { date: dayStartUtc },
          orderBy: { scheduledAt: 'asc' }
        }
      }
    })
  },

  async getOrCreateWeeklyPlan(userId: string, date: Date | string, status: string = 'DRAFT') {
    const weekStart = this.getWeekStartUtc(date)
    const weekEnd = this.getWeekEndUtc(date)

    const existing = await prisma.nutritionPlan.findFirst({
      where: {
        userId,
        startDate: weekStart
      },
      include: {
        meals: true
      }
    })

    if (existing) return existing

    try {
      return await prisma.nutritionPlan.create({
        data: {
          userId,
          startDate: weekStart,
          endDate: weekEnd,
          status
        },
        include: {
          meals: true
        }
      })
    } catch (error: any) {
      if (error?.code === 'P2002') {
        const raced = await prisma.nutritionPlan.findFirst({
          where: {
            userId,
            startDate: weekStart
          },
          include: {
            meals: true
          }
        })
        if (raced) return raced
      }
      throw error
    }
  },

  getWindowSummaryForDay(daySummary: any, windowType: string) {
    const windows = Array.isArray(daySummary?.fuelingPlan?.windows)
      ? daySummary.fuelingPlan.windows
      : []
    return windows.find((window: any) => this.resolveWindowKey(window) === windowType)
  },

  buildTargetJson(window: any, fallbackTotals?: any) {
    const plannedWorkoutIds = windowWorkoutIds(window)
    return {
      ...(plannedWorkoutIds.length > 0 ? { plannedWorkoutIds } : {}),
      carbs: Number(window?.targetCarbs ?? fallbackTotals?.carbs ?? 0),
      protein: Number(window?.targetProtein ?? fallbackTotals?.protein ?? 0),
      kcal: Number(window?.targetKcal ?? fallbackTotals?.kcal ?? 0)
    }
  },

  normalizeMealPayload(meal: any) {
    const total = (value: unknown, unit: string) => parseQuantity(value, unit) ?? 0
    const normalizedTotals = {
      carbs: total(meal?.totals?.carbs ?? meal?.carbs, 'g'),
      protein: total(meal?.totals?.protein ?? meal?.protein, 'g'),
      kcal: total(
        meal?.totals?.kcal ?? meal?.totals?.calories ?? meal?.kcal ?? meal?.calories,
        'kcal'
      ),
      fat: total(meal?.totals?.fat ?? meal?.fat, 'g')
    }

    // These say that the draft picked the meal, or what happened to it where it was copied from;
    // one that is saved here was chosen and is not eaten yet.
    const {
      autoGenerated,
      generatedFrom,
      earlierItemIds,
      earlierItemCarbs,
      earlierCarbs,
      eatenBefore,
      allocation,
      completedAt,
      skippedAt,
      isLogged,
      loggedAt,
      savedAt,
      ...chosen
    } = meal || {}

    // A copied part of a split recipe keeps only the ingredients of that part.
    const partOf = (rows: any[]) =>
      mealShare(meal) === 1
        ? rows
        : rows.map((row) => row && { ...row, quantity: mealIngredientQuantity(meal, row) })

    return {
      ...chosen,
      ...(Array.isArray(meal?.items) && { items: partOf(meal.items) }),
      ...(Array.isArray(meal?.ingredients) && {
        ingredients: partOf(meal.ingredients).map((ingredient: any) =>
          ingredient && !ingredient.item && ingredient.name
            ? { ...ingredient, item: ingredient.name }
            : ingredient
        )
      }),
      title:
        this.sanitizeMealTitle(meal?.title) ||
        this.sanitizeMealTitle(meal?.name) ||
        meal?.title ||
        meal?.name ||
        'Meal',
      totals: normalizedTotals,
      savedAt: new Date().toISOString()
    }
  },

  matchPlanMealToWindow(planMeal: any, window: any, dayWindows: any[] = []) {
    return mealBelongsToWindow(planMeal, window, dayWindows)
  },

  /**
   * The meal of a renamed slot, or of one whose key is built differently now, takes the current
   * key, so that saving or generating a meal for the slot finds it instead of adding a second one.
   */
  async adoptSlotKey(meal: any, window: any, dayMeals: any[]) {
    const windowType = resolveWindowKey(window)
    if (window.type !== 'DAILY_BASE' || meal.windowType === windowType) return
    if (dayMeals.some((other) => other.windowType === windowType)) return
    await updateMealIfUnchanged(meal, { windowType })
  },

  /**
   * The key for a new meal of a window. Keys of workout windows are counted anew when sessions
   * change, so another session's meal can still hold this one. The meal is found by its session.
   */
  freeWindowKey(window: any, key: string, dayMeals: any[], dayWindows: any[]) {
    const taken = new Set(dayMeals.map((meal) => String(meal.windowType)))
    if (!taken.has(key) || windowWorkoutIds(window).length === 0) return key

    for (const other of dayWindows) taken.add(resolveWindowKey(other))
    let ordinal = 1
    while (taken.has(`${window.type}#${ordinal}`)) ordinal += 1
    return `${window.type}#${ordinal}`
  },

  /**
   * Fits the saved meals of a day to its new windows. Meals that the draft picked follow the new
   * targets, or go when their window is gone. Of a meal the athlete chose only the target and the
   * time follow the window, and one that is done, skipped or in the past stays as it is.
   */
  async alignDayMeals(
    planMeals: any[],
    dateKey: string,
    windows: any[],
    loadPicker: () => Promise<MealPicker>
  ) {
    if (windows.length === 0) return

    const dayMeals = () => planMeals.filter((meal) => toDateKey(meal.date) === dateKey)
    const isAhead = (meal: any) => new Date(meal.scheduledAt).getTime() > Date.now()
    const remove = async (meal: any) => {
      if (await deleteMealIfUnchanged(meal)) planMeals.splice(planMeals.indexOf(meal), 1)
    }
    const assigned = new Set<any>()
    let pick: MealPicker | undefined

    for (const window of windows) {
      const open = dayMeals().filter((meal) => !assigned.has(meal))
      const meal = mealOfWindow(open, window, windows)
      if (!meal) continue
      assigned.add(meal)

      for (const other of open) {
        const isSecond = other !== meal && mealBelongsToWindow(other, window, windows)
        if (isSecond && isUntouchedGeneratedMeal(other) && isAhead(other)) await remove(other)
      }
      await this.adoptSlotKey(meal, window, dayMeals())

      const isPlanned = String(meal.status || 'PLANNED').toUpperCase() === 'PLANNED'
      if (isWindowOver(window) || !isPlanned) continue

      const isGenerated = isUntouchedGeneratedMeal(meal)
      if (isGenerated && window.targetCarbs != null && Number(window.targetCarbs) <= 0) {
        await remove(meal)
        continue
      }

      // A new allergy, diet or strategy: another meal takes its place, if there is one.
      const isExcluded =
        isGenerated && (pick ??= await loadPicker()).excludes(meal.mealJson, window)

      const scheduledAt = new Date(window.startTime)
      const isMoved = new Date(meal.scheduledAt).getTime() !== scheduledAt.getTime()
      const targetJson = this.buildTargetJson(window, meal.mealJson?.totals)
      if (!isExcluded && hasSameTargets(meal.targetJson, targetJson)) {
        if (isMoved || !hasSameSessions(meal.targetJson, targetJson)) {
          await updateMealIfUnchanged(meal, { targetJson, scheduledAt })
        }
        continue
      }
      if (!isGenerated) {
        await updateMealIfUnchanged(meal, { targetJson, scheduledAt })
        continue
      }

      pick ??= await loadPicker()
      const options = await pick(withOpenTargets(window, meal.mealJson?.earlierCarbs))
      const option = options.find((entry: any) => entry?.id === meal.mealJson.id) || options[0]
      // Without a meal that fits, the old targets stay, so that the next time tries again. A meal
      // that is now too large goes.
      if (option) {
        const mealJson = { ...generatedMealJson(option), ...eatenEarlier(meal.mealJson) }
        await updateMealIfUnchanged(meal, { targetJson, scheduledAt, mealJson })
      } else if (
        isExcluded ||
        (window.targetCarbs != null &&
          exceedsCarbTarget(Number(meal.mealJson?.totals?.carbs || 0), Number(window.targetCarbs)))
      ) {
        await remove(meal)
      } else if (isMoved) {
        await updateMealIfUnchanged(meal, { scheduledAt })
      }
    }

    for (const meal of dayMeals()) {
      if (!assigned.has(meal) && isUntouchedGeneratedMeal(meal) && isAhead(meal)) await remove(meal)
    }
  },

  /**
   * Writes days into the summary of a weekly plan; the other days stay as they are stored. Returns
   * false, with nothing written, when the plan is no longer the one the draft was made from.
   */
  async saveDaySummaries(
    planId: string,
    entries: any[],
    draft?: { endDate: Date; madeFrom: Date }
  ): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      const stored = await prisma.nutritionPlan.findFirst({
        where: { id: planId },
        select: { summaryJson: true, updatedAt: true }
      })
      if (!stored) return true
      if (draft && new Date(stored.updatedAt).getTime() !== new Date(draft.madeFrom).getTime()) {
        return false
      }

      // Nothing new: a new version of the plan would only make a draft start again.
      const storedDays = summaryDaysOf(stored.summaryJson)
      const isStored = (entry: any) => {
        const day = storedDays.find(({ date }) => date === entry.date)
        return day && isDeepStrictEqual(day, JSON.parse(JSON.stringify(entry)))
      }
      if (!draft && entries.every(isStored)) return true

      const days = [
        ...storedDays.filter((day) => !entries.some((entry) => entry.date === day.date)),
        ...entries
      ].sort((a, b) => String(a.date).localeCompare(String(b.date)))
      const generatedAt = draft
        ? new Date().toISOString()
        : (stored.summaryJson as any)?.generatedAt

      try {
        await prisma.nutritionPlan.update({
          where: { id: planId, updatedAt: stored.updatedAt },
          data: {
            ...(draft && { status: 'DRAFT', endDate: draft.endDate }),
            summaryJson: { days, ...(generatedAt && { generatedAt }) } as any,
            // Later than before also within one millisecond, so that a draft notices the change.
            updatedAt: new Date(Math.max(Date.now(), new Date(stored.updatedAt).getTime() + 1))
          }
        })
        return true
      } catch (error) {
        if (draft && isWriteConflict(error)) return false
        if (!isWriteConflict(error) || attempt === WRITE_ATTEMPTS) throw error
      }
    }
  },

  /** Brings a weekly plan, read with the meals of the day, in line with new targets of that day. */
  async followDayPlan(userId: string, plan: any, dateKey: string, fuelingPlan: any) {
    try {
      await this.alignDayMeals(plan.meals || [], dateKey, fuelingPlan?.windows || [], () =>
        this.loadMealPicker(userId)
      )
      await this.saveDaySummaries(plan.id, [daySummaryOf(dateKey, fuelingPlan)])
    } catch (error) {
      console.error('[nutritionPlanService] could not update the weekly plan', error)
    }
  },

  /** `followDayPlan` for days that are in a weekly plan but have no stored targets of their own. */
  async refreshPlannedDays(userId: string, dateKeys: string[]) {
    for (const dateKey of dateKeys) {
      const plan = await this.findPlanForDate(userId, dateKey)
      const isInPlan =
        plan &&
        (plan.meals?.length > 0 ||
          summaryDaysOf(plan.summaryJson).some((day) => day.date === dateKey))
      if (!isInPlan) continue

      const fuelingPlan = await this.getLivePlan(userId, toDayStartUtc(dateKey))
      if (fuelingPlan) await this.followDayPlan(userId, plan, dateKey, fuelingPlan)
    }
  },

  /** Picks catalog meals for one athlete. The settings and the catalog are read once. */
  async loadMealPicker(userId: string): Promise<MealPicker> {
    const [settings, user, templates] = await Promise.all([
      prisma.userNutritionSettings.findUnique({
        where: { userId },
        select: {
          dietaryProfile: true,
          foodAllergies: true,
          foodIntolerances: true,
          lifestyleExclusions: true
        }
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: { weight: true, weightSourceMode: true }
      }),
      prisma.mealOptionCatalog.findMany()
    ])
    const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
      weight: user?.weight,
      weightSourceMode: user?.weightSourceMode
    })
    const context = {
      constraints: {
        dietaryProfile: toUpperList(settings?.dietaryProfile),
        foodAllergies: toUpperList(settings?.foodAllergies),
        foodIntolerances: toUpperList(settings?.foodIntolerances),
        lifestyleExclusions: toUpperList(settings?.lifestyleExclusions)
      },
      athlete: athleteWeight(effectiveWeight.value)
    }

    const excluded = dietaryConstraintValues(context.constraints)
    const excludes: MealPicker['excludes'] = (mealJson, window) => {
      const template = templates.find((entry) => entry.id === mealJson?.id)
      return (
        mealNamesExcludedFood(mealJson, excluded) ||
        Boolean(
          template && !isTemplateAllowed(template, context.constraints, window.fuelingStrategy)
        )
      )
    }

    const pick = (window: any, targetContext = {}) =>
      mealRecommendationService.selectFromCatalog(
        { ...context, targetContext },
        'MEAL',
        window.type,
        {
          // Without a target the context gives one, while zero means nothing to eat.
          carbs: window.targetCarbs == null ? undefined : Number(window.targetCarbs),
          protein: Number(window.targetProtein || 0),
          kcal: Number(window.targetKcal || 0),
          durationHours:
            (new Date(window.endTime).getTime() - new Date(window.startTime).getTime()) / 3_600_000,
          strategy: window.fuelingStrategy
        },
        templates
      )
    return Object.assign(pick, { excludes })
  },

  isWindowMealActive(planMeal: any) {
    const status = String(planMeal?.status || 'PLANNED').toUpperCase()
    return status !== 'SKIPPED' && status !== 'REPLACED'
  },

  /** Stored windows, each marked with the saved meal that belongs to it, if any. */
  markSavedMeals(windows: any[], planMeals: any[]) {
    return windows.map((window: any) => {
      const activeMeal = mealOfWindow(
        planMeals.filter((planMeal: any) => this.isWindowMealActive(planMeal)),
        window,
        windows
      )

      return {
        ...window,
        isLocked: !!activeMeal,
        lockedMealId: activeMeal?.id ?? null,
        lockedMeal: activeMeal?.mealJson || null
      }
    })
  },

  async syncNutritionLocksForDate(userId: string, date: Date | string) {
    const dayStartUtc = toDayStartUtc(date)

    for (let attempt = 1; ; attempt++) {
      const [nutrition, plan] = await Promise.all([
        prisma.nutrition.findUnique({
          where: { userId_date: { userId, date: dayStartUtc } }
        }),
        this.findPlanForDate(userId, dayStartUtc)
      ])

      if (!nutrition || !plan || !(nutrition.fuelingPlan as any)?.windows) return

      const stored = nutrition.fuelingPlan as any
      const storedWindows = Array.isArray(stored.windows) ? stored.windows : []
      const windows = this.markSavedMeals(storedWindows, plan.meals || [])
      if (isDeepStrictEqual(windows, storedWindows)) return
      const fuelingPlan = { ...stored, windows }

      try {
        // A recalculation in the meantime has newer windows, which must not be written over.
        await prisma.nutrition.update({
          where: { id: nutrition.id, updatedAt: nutrition.updatedAt },
          data: { fuelingPlan }
        })
        return
      } catch (error) {
        if (!isWriteConflict(error) || attempt === WRITE_ATTEMPTS) throw error
      }
    }
  },

  /**
   * The saved meals and windows of a range. Both are listed under the local day they are eaten on;
   * `date` of a meal and `planDate` of a moved window keep the day of the workout.
   */
  async getPlanForRange(userId: string, startDate: Date, endDate: Date) {
    const timezone = await getUserTimezone(userId)
    const startKey = toDateKey(startDate)
    const endKey = toDateKey(endDate)
    // A meal around midnight is stored with the day before or after the one it is eaten on.
    const readStart = addUtcDays(startDate, -1)
    const readEnd = addUtcDays(endDate, 1)

    const readPlans = await prisma.nutritionPlan.findMany({
      where: {
        userId,
        startDate: { lte: readEnd },
        endDate: { gte: readStart }
      },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      include: {
        meals: {
          where: {
            date: {
              gte: readStart,
              lte: readEnd
            }
          },
          orderBy: [{ date: 'asc' }, { scheduledAt: 'asc' }]
        }
      }
    })
    if (!readPlans.length) return null

    const mergedMealsMap = new Map<string, any>()
    for (const plan of readPlans) {
      for (const meal of plan.meals) {
        const dateKey = toDateKey(meal.date)
        const eatingDate = eatingDateKey(
          meal.windowType,
          meal.scheduledAt,
          dateKey,
          timezone,
          windowWorkoutIds(meal.targetJson)
        )
        if (eatingDate < startKey || eatingDate > endKey) continue

        const key = `${dateKey}|${meal.windowType}`
        const existing = mergedMealsMap.get(key)
        if (
          !existing ||
          new Date(meal.updatedAt).getTime() > new Date(existing.updatedAt).getTime()
        ) {
          mergedMealsMap.set(key, { ...meal, eatingDate })
        }
      }
    }

    const primary =
      readPlans.find(
        (plan) =>
          !plan.startDate ||
          (toDateKey(plan.startDate) <= endKey && toDateKey(plan.endDate) >= startKey)
      ) ?? readPlans[0]!
    const summaryJson = this.mergeSummaries(readPlans, primary, startKey, endKey, timezone)
    // A plan of the week before or after counts only with what is eaten in this range.
    const overlaps =
      toDateKey(primary.startDate) <= endKey && toDateKey(primary.endDate) >= startKey
    if (
      primary.startDate &&
      !overlaps &&
      !mergedMealsMap.size &&
      !summaryDaysOf(summaryJson).length
    )
      return null

    const meals = Array.from(mergedMealsMap.values()).sort(
      (a: any, b: any) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
    )
    const markMeal = meals.length ? await loadMealMarker(userId) : null

    await this.markCoveredWindows(userId, summaryJson, meals, timezone)

    return {
      ...primary,
      summaryJson,
      meals: markMeal
        ? meals.map((meal: any) => ({ ...meal, mealJson: markMeal(meal.mealJson) }))
        : meals
    }
  },

  /**
   * Marks the windows without a meal for which enough was logged. A draft plans nothing there, and
   * nothing is missing.
   */
  async markCoveredWindows(userId: string, summaryJson: any, meals: any[], timezone: string) {
    const byPlanDay = new Map<string, any[]>()
    for (const day of summaryDaysOf(summaryJson)) {
      for (const window of day.fuelingPlan?.windows ?? []) {
        const key = window.planDate ?? day.date
        byPlanDay.set(key, [...(byPlanDay.get(key) ?? []), window])
      }
    }
    // Food is logged for days that have begun somewhere on earth
    const lastDay = toDateKey(addUtcDays(new Date(), 1))
    const planDays = [...byPlanDay.keys()].filter((key) => key <= lastDay).sort()
    if (planDays.length === 0) return

    const rows = await nutritionRepository.getForUser(userId, {
      startDate: addUtcDays(new Date(planDays[0]!), -1),
      endDate: addUtcDays(new Date(planDays.at(-1)!), 1)
    })
    const readRow = async (day: Date) =>
      (rows ?? []).find((row) => toDateKey(row.date) === toDateKey(day)) ?? null

    for (const key of planDays) {
      const windows = byPlanDay.get(key)!
      const dayMeals = meals.filter((meal) => toDateKey(meal.date) === key)
      const foodAround = await this.loadFoodAround(
        userId,
        new Date(key),
        timezone,
        windows,
        readRow
      )
      for (const window of windows) {
        const target = toFiniteNumber(window.targetCarbs)
        if (target <= 0 || mealOfWindow(dayMeals, window, windows)) continue
        const eaten = foodAround.eatenFor(window)
        window.isCovered = eaten >= target || isCarbTargetCovered(target, target - eaten)
      }
    }
  },

  /** The day summaries of a range, which can lie in several weekly plans, newest plan first. */
  mergeSummaries(
    plans: any[],
    primary: any,
    startKey: string,
    endKey: string,
    timezone: string
  ): any {
    const stored = new Map<string, any>()
    for (const plan of plans) {
      for (const day of summaryDaysOf(plan.summaryJson)) {
        if (!stored.has(day.date)) stored.set(day.date, day)
      }
    }
    if (stored.size === 0) return primary.summaryJson ?? null

    const windowsByDay = new Map<string, any[]>()
    const leftByDay = new Map<string, any[]>()
    for (const [date, day] of stored) {
      for (const window of day.fuelingPlan?.windows ?? []) {
        const eatingDate = eatingDateKey(
          window.type,
          window.startTime,
          date,
          timezone,
          windowWorkoutIds(window)
        )
        const windows = windowsByDay.get(eatingDate) ?? []
        windows.push(eatingDate === date ? window : { ...window, planDate: date })
        windowsByDay.set(eatingDate, windows)
        if (eatingDate !== date) leftByDay.set(date, [...(leftByDay.get(date) ?? []), window])
      }
    }

    const days = [...new Set([...stored.keys(), ...windowsByDay.keys()])]
      .filter((date) => date >= startKey && date <= endKey)
      .sort()
      .map((date) => {
        const day = stored.get(date) ?? { date }
        if (!day.fuelingPlan && !windowsByDay.has(date)) return day
        const windows = windowsByDay.get(date) ?? []
        // The targets that the athlete set by hand are those of the whole day.
        const arrived = day.isManualLock ? [] : windows.filter((window) => window.planDate)
        const left = day.isManualLock ? [] : (leftByDay.get(date) ?? [])
        return {
          ...day,
          ...(day.targets && { targets: shiftTotals(day.targets, arrived, left) }),
          fuelingPlan: {
            ...day.fuelingPlan,
            ...(day.fuelingPlan?.dailyTotals && {
              dailyTotals: shiftTotals(day.fuelingPlan.dailyTotals, arrived, left)
            }),
            windows
          }
        }
      })
    return { ...primary.summaryJson, days }
  },

  /** The computed, unsaved plan of a day. A failure only costs what is derived from it. */
  async getLivePlan(userId: string, date: Date): Promise<any | null> {
    try {
      const result = (await metabolicService.calculateFuelingPlanForDate(userId, date, {
        persist: false
      })) as any
      return result?.plan ?? null
    } catch (error) {
      console.warn('[nutritionPlanService] could not compute the fueling plan', error)
      return null
    }
  },

  /** The stored windows of a day, or the computed ones when the stored ones lack the wanted one. */
  async dayWindowsWith(
    userId: string,
    date: Date,
    findWanted: (windows: any[]) => unknown
  ): Promise<any[]> {
    const dayStartUtc = toDayStartUtc(date)
    const nutrition = await prisma.nutrition.findUnique({
      where: { userId_date: { userId, date: dayStartUtc } }
    })
    const windows = (nutrition?.fuelingPlan as any)?.windows
    const stored: any[] = Array.isArray(windows) ? windows : []
    if (findWanted(stored)) return stored
    const livePlan = await this.getLivePlan(userId, dayStartUtc)
    return livePlan?.windows?.length ? livePlan.windows : stored
  },

  /** The sessions of the workout window that has this key, or this bare type, now. */
  async workoutIdsOfWindow(userId: string, date: Date, key: string): Promise<string[]> {
    if (key.startsWith('DAILY_BASE')) return []
    const find = (windows: any[]) => findDayWindow(windows, key)
    return windowWorkoutIds(find(await this.dayWindowsWith(userId, date, find)))
  },

  async lockMeal(
    userId: string,
    date: Date | string,
    windowType: string,
    meal: any,
    slotName?: string,
    options?: {
      windowAssignments?: WindowAssignment[]
      windowKey?: string
      plannedWorkoutIds?: string[]
      /**
       * The saved meals that the athlete saw in these windows, empty for none. With it, a meal that
       * was chosen or changed since is not written over. Older clients do not send it.
       */
      seenMeals?: SeenMeal[]
      /** Checks the meals and the windows of the day for an action approved earlier. */
      refuseIfChanged?: (day: { meals: any[]; windows: any[] }) => { error: string } | null
    }
  ) {
    const timezone = await getUserTimezone(userId)
    const dayStartUtc = toDayStartUtc(date)
    const rawAssignments: WindowAssignment[] =
      Array.isArray(options?.windowAssignments) && options.windowAssignments.length > 0
        ? options.windowAssignments
        : [
            {
              windowType,
              slotName,
              windowKey: options?.windowKey,
              plannedWorkoutIds: options?.plannedWorkoutIds
            }
          ]
    if (
      rawAssignments.some((assignment) => TARGET_KEYS.some((key) => Number(assignment[key]) < 0))
    ) {
      throw createError({
        statusCode: 400,
        message: 'The targets of a meal window cannot be negative.'
      })
    }

    const nutrition = await prisma.nutrition.findUnique({
      where: { userId_date: { userId, date: dayStartUtc } }
    })
    let dayPlan = nutrition?.fuelingPlan as any
    let dayWindows: any[] = Array.isArray(dayPlan?.windows) ? dayPlan.windows : []
    let isLivePlan = false

    const resolved: Array<WindowAssignment & { key: string; window?: any }> = []
    for (const assignment of rawAssignments) {
      const key = this.normalizeWindowType(
        assignment.windowType,
        assignment.slotName,
        assignment.label,
        assignment.windowKey
      )
      const sessionIds = windowWorkoutIds(assignment)
      const findOwn = () => {
        if (sessionIds.length > 0) return windowOfSessions(dayWindows, key, sessionIds)
        if (key !== 'DAILY_BASE') return findDayWindow(dayWindows, key)
        const slots = dayWindows.filter((window) => window.type === 'DAILY_BASE')
        return slots.length === 1 ? slots[0] : undefined
      }

      let window = findOwn()
      // Days ahead often have no stored plan yet, but the meal needs its time and its session.
      if (!window && !isLivePlan) {
        const livePlan = await this.getLivePlan(userId, dayStartUtc)
        isLivePlan = true
        if (livePlan?.windows?.length) {
          dayPlan = livePlan
          dayWindows = livePlan.windows
          window = findOwn()
        }
      }
      if (!window && key === 'DAILY_BASE') {
        const slots = dayWindows
          .filter((other) => other.type === 'DAILY_BASE')
          .map((other) => resolveWindowKey(other))
        throw createError({
          statusCode: 400,
          message: `Name the meal slot, for example DAILY_BASE:lunch.${
            slots.length ? ` This day has ${slots.join(', ')}.` : ''
          }`
        })
      }

      // The sessions changed since the window was offered. A past day is only recorded, but not for
      // another session than the one the meal was chosen for.
      const isRefused = sessionIds.length > 0 || dayStartUtc >= getUserLocalDate(timezone)
      if (!window && dayWindows.length === 0 && sessionIds.length > 0) {
        throw createError({
          statusCode: 409,
          message: `The workout of this ${key} window could not be found in the plan of the day. Nothing was saved. Try again, or ask for new meal recommendations.`
        })
      }
      if (!window && dayWindows.length > 0 && isRefused) {
        throw createError({
          statusCode: 409,
          message: `This day has no ${key} window any more. Nothing was saved. Ask for new meal recommendations. Its windows now: ${dayWindows.map((other) => resolveWindowKey(other)).join(', ')}.`
        })
      }

      const windowKey = window ? resolveWindowKey(window) : key
      if (resolved.some((other) => other.key === windowKey)) continue
      resolved.push({ ...assignment, key: windowKey, window })
    }

    const plan = await this.getOrCreateWeeklyPlan(userId, dayStartUtc, 'ACTIVE')
    const dateKey = toDateKey(dayStartUtc)
    const dayMeals: any[] = (plan.meals || []).filter((meal) => toDateKey(meal.date) === dateKey)
    if (options?.refuseIfChanged) {
      // Read after `dayMeals`: a change from here on fails the write below.
      const current = await this.findPlanForDate(userId, dayStartUtc)
      const refusal = options.refuseIfChanged({
        meals: current?.meals ?? [],
        windows: dayWindows
      })
      if (refusal) throw createError({ statusCode: 409, message: refusal.error })
    }
    const onlyUnchanged = Boolean(options?.seenMeals || options?.refuseIfChanged)
    const normalizedMeal = this.normalizeMealPayload(meal)

    const foodAround = await this.loadFoodAround(userId, dayStartUtc, timezone, dayWindows)
    const coverage = resolved.map((assignment) => {
      const { window } = assignment
      const target = toFiniteNumber(assignment.targetCarbs ?? window?.targetCarbs)
      if (!window) return { target, eaten: 0, open: target, saved: undefined, food: [] }
      const saved = mealOfWindow(dayMeals, window, dayWindows)
      const eaten = foodAround.eatenFor(window, saved ? [saved] : [])
      const open = Math.max(0, target - eaten)
      return { target, eaten, open, saved, food: foodAround.foodFor(window) }
    })

    // A meal for several windows follows what is still open in each. A covered one gets no part, and
    // keeps the meal that was eaten there. One that is still planned there has to give way.
    let openWeights: number[] | undefined
    if (coverage.some(({ eaten }) => eaten > 0)) {
      const open = coverage.map(({ target, open }) =>
        isCarbTargetCovered(target, open) ? 0 : open
      )
      if (resolved.length > 1 && open.some((carbs) => carbs > 0)) {
        for (let index = resolved.length - 1; index >= 0; index -= 1) {
          const { saved } = coverage[index]!
          const isToEat = saved && String(saved.status || '').toUpperCase() !== 'DONE'
          if (open[index]! > 0 || isToEat) continue
          resolved.splice(index, 1)
          coverage.splice(index, 1)
          open.splice(index, 1)
        }
        openWeights = open
      }
    }

    // The meal is split by the first macro that the windows have targets for, else evenly.
    const weightKey = TARGET_KEYS.find(
      (key) => resolved.reduce((sum, assignment) => sum + Number(assignment[key] || 0), 0) > 0
    )
    const weights =
      openWeights ??
      resolved.map((assignment) => (weightKey ? Number(assignment[weightKey] || 0) : 1))
    const weightTotal = weights.reduce((sum, weight) => sum + weight, 0)
    let weightBefore = 0

    const writes: any[] = []
    for (const [index, assignment] of resolved.entries()) {
      const { key, window } = assignment
      const shareBefore = weightBefore / weightTotal
      weightBefore += weights[index]!
      const shareAfter = weightBefore / weightTotal
      // Rounding the running total keeps the sum of the parts equal to the meal.
      const portion = (total: number) =>
        Math.round(total * shareAfter) - Math.round(total * shareBefore)
      const totals = {
        carbs: portion(normalizedMeal.totals.carbs),
        protein: portion(normalizedMeal.totals.protein),
        kcal: portion(normalizedMeal.totals.kcal),
        fat: portion(normalizedMeal.totals.fat)
      }
      const mealJson: any = {
        ...normalizedMeal,
        totals,
        allocation: {
          ratio: weights[index]! / weightTotal,
          splitAcrossWindows: resolved.length > 1,
          normalizedWindowType: key
        }
      }

      const hasExplicitTarget =
        assignment.targetCarbs != null ||
        assignment.targetProtein != null ||
        assignment.targetKcal != null
      const plannedWorkoutIds = windowWorkoutIds(window)
      // The meal's own totals are the target only when neither the request nor the window has one:
      // else comparing the target with what is planned would say nothing.
      const targetJson = this.buildTargetJson(
        {
          ...window,
          targetCarbs: assignment.targetCarbs ?? window?.targetCarbs,
          targetProtein: assignment.targetProtein ?? window?.targetProtein,
          targetKcal: assignment.targetKcal ?? window?.targetKcal
        },
        totals
      )

      // The window's clock time, so a manually locked meal doesn't sort to midnight while
      // generated ones sit at their window start.
      const windowStart = window?.startTime ? new Date(window.startTime) : null
      const scheduledAt =
        windowStart && !Number.isNaN(windowStart.getTime()) ? windowStart : dayStartUtc

      const saved = window && mealOfWindow(dayMeals, window, dayWindows)
      if (saved) await this.adoptSlotKey(saved, window, dayMeals)
      const replaced = window ? saved : dayMeals.find((other) => other.windowType === key)
      const isSameMeal =
        Boolean(replaced) && String(replaced.mealJson?.title || '') === mealJson.title
      if (replaced) {
        Object.assign(
          mealJson,
          await this.eatenBeforeReplacing(userId, replaced, timezone, isSameMeal)
        )
      }
      // A meal that only needs to cover the rest is not the one that was eaten already.
      const { food, open } = coverage[index]!
      if (!isSameMeal && food.length > 0 && !exceedsCarbTarget(totals.carbs, open)) {
        // Here the food has its whole amount, which takes the place of what was noted before.
        const { earlierItemIds, earlierItemCarbs } = mealJson
        const noted = { ...earlierItemCarbs, ...Object.fromEntries(food.map(({ id }) => [id, 0])) }
        Object.assign(mealJson, withEarlierFood({ earlierItemIds, earlierItemCarbs: noted }, food))
      }
      const windowType = saved
        ? saved.windowType
        : window
          ? this.freeWindowKey(window, key, dayMeals, dayWindows)
          : key

      const occupant = dayMeals.find((other) => other.windowType === windowType)
      if (options?.seenMeals && !isMealAsSeen(occupant, options.seenMeals)) {
        throw mealChangedError()
      }

      writes.push({
        occupant,
        where: { planId_date_windowType: { planId: plan.id, date: dayStartUtc, windowType } },
        create: {
          planId: plan.id,
          date: dayStartUtc,
          windowType,
          scheduledAt,
          status: 'PLANNED',
          targetJson,
          mealJson
        },
        update: {
          mealJson: { ...mealJson, replacedPreviousTitle: undefined },
          status: 'PLANNED',
          scheduledAt,
          // The session ids must follow the meal even when no targets were sent.
          ...((hasExplicitTarget || plannedWorkoutIds.length > 0) && { targetJson }),
          actualNutritionItemId: null,
          updatedAt: new Date()
        }
      })
    }

    // A meal for several windows is saved for all of them or for none.
    const save = ({ occupant, ...write }: any) => {
      if (!onlyUnchanged) return prisma.nutritionPlanMeal.upsert(write)
      return occupant
        ? prisma.nutritionPlanMeal.update({
            where: { id: occupant.id, updatedAt: occupant.updatedAt },
            data: write.update
          })
        : prisma.nutritionPlanMeal.create({ data: write.create })
    }
    let persistedPlanMeals: any[]
    try {
      persistedPlanMeals =
        writes.length === 1
          ? [await save(writes[0])]
          : await prisma.$transaction(writes.map((write) => save(write)))
    } catch (error) {
      if (onlyUnchanged && isWriteConflict(error)) throw mealChangedError()
      throw error
    }

    // Without its windows the day would show this one meal as all there is to plan.
    if (!summaryDaysOf(plan.summaryJson).some((day) => day.date === dateKey)) {
      const summaryPlan = dayPlan?.windows?.length
        ? dayPlan
        : isLivePlan
          ? null
          : await this.getLivePlan(userId, dayStartUtc)
      if (summaryPlan) {
        try {
          await this.saveDaySummaries(plan.id, [daySummaryOf(dateKey, summaryPlan)])
        } catch (error) {
          console.error('[nutritionPlanService] could not save the day summary', error)
        }
      }
    }

    await this.syncNutritionLocksForDate(userId, dayStartUtc)
    await this.reconcileLoggedMealsForDate(userId, dayStartUtc, timezone)

    if (persistedPlanMeals.length === 1) {
      return persistedPlanMeals[0]
    }

    return {
      id: persistedPlanMeals[0]?.id || null,
      planId: plan.id,
      date: dayStartUtc,
      windowType: 'MULTI',
      status: 'PLANNED',
      meals: persistedPlanMeals
    }
  },

  async generateDraftPlan(
    userId: string,
    startDate: Date,
    endDate: Date,
    attempt = 1,
    /** Days that got meals, also in an earlier attempt, which has saved them already. */
    createdDays = new Set<string>()
  ): Promise<any> {
    // Days are enumerated at UTC midnights: eachDayOfInterval steps host-local midnights,
    // which drifts against the UTC date keys the meals are stored under whenever the server
    // does not run in UTC.
    const rangeStart = toDayStartUtc(startDate)
    const lastDay = toDayStartUtc(endDate)
    const dayCount = Math.round((lastDay.getTime() - rangeStart.getTime()) / 86_400_000) + 1
    if (dayCount < 1) {
      throw createError({
        statusCode: 400,
        message: 'Start date must not be after end date'
      })
    }
    if (dayCount > MAX_DRAFT_DAYS) {
      throw createError({
        statusCode: 400,
        message: `A nutrition plan can cover at most ${MAX_DRAFT_DAYS} days at a time.`
      })
    }
    const days = Array.from({ length: dayCount }, (_, index) => addUtcDays(rangeStart, index))

    // Each day's meals belong to the plan whose Monday-Sunday week covers that day. A range
    // may cross a week boundary (a client ahead of UTC serializes its local Monday as the
    // previous UTC Sunday), and resolving one plan from the start date both dropped the later
    // days and hid meals locked into the next week's plan from the dedupe map, duplicating
    // them (CW-667).
    const plansByWeekStart = new Map<string, any>()
    const planForDay = async (day: Date) => {
      const weekKey = toDateKey(this.getWeekStartUtc(day))
      let weekPlan = plansByWeekStart.get(weekKey)
      if (!weekPlan) {
        weekPlan = await this.getOrCreateWeeklyPlan(userId, day, 'DRAFT')
        plansByWeekStart.set(weekKey, weekPlan)
      }
      return weekPlan
    }
    const rangeEndInclusive = new Date(
      (days[days.length - 1] ?? lastDay).getTime() + 86_400_000 - 1
    )

    // Read before the targets are calculated: when a plan changes from here on, its days may have
    // newer targets, and the draft is made again.
    for (const day of days) await planForDay(day)

    const [timezone, pick, fuelingPlansByDay, rangeNutritionRows] = await Promise.all([
      getUserTimezone(userId),
      this.loadMealPicker(userId),
      days.length > 0
        ? metabolicService.calculateFuelingPlansForRange(userId, days[0]!, days[days.length - 1]!, {
            persist: false
          })
        : Promise.resolve(new Map()),
      days.length > 0
        ? nutritionRepository.getForUser(userId, {
            startDate: days[0]!,
            endDate: rangeEndInclusive
          })
        : Promise.resolve([])
    ])

    const nutritionByDate = new Map<string, any>()
    for (const row of rangeNutritionRows || []) {
      nutritionByDate.set(toDateKey(row.date), row)
    }

    const daySummaries: any[] = []
    const pendingCreates: any[] = []
    const readRow = this.cachedNutritionReader(userId)

    for (const day of days) {
      const dateKey = toDateKey(day)
      const plan = await planForDay(day)
      const fuelingPlan = fuelingPlansByDay.get(dateKey)?.plan
      const windows: any[] = Array.isArray(fuelingPlan?.windows) ? fuelingPlan.windows : []
      const planMeals: any[] = (plan.meals ??= [])
      await this.alignDayMeals(planMeals, dateKey, windows, async () => pick)

      const dayMeals: any[] = planMeals.filter((meal) => toDateKey(meal.date) === dateKey)
      const dayNutrition = nutritionByDate.get(dateKey)
      const dayActualCarbs = Math.max(0, Number(dayNutrition?.carbs || 0))
      const loggedItems = this.buildLoggedItems(dayNutrition, timezone, day)
      const windowCarbs = windows.reduce(
        (sum, window) => sum + Math.max(0, Number(window.targetCarbs || 0)),
        0
      )
      const goal = Number(dayNutrition?.carbsGoal || 0)
      // A target of zero that was set by hand means no carbohydrate, not "no target".
      const hasLockedGoal = Boolean(dayNutrition?.isManualLock) && dayNutrition.carbsGoal != null
      const dayTargetCarbs = hasLockedGoal
        ? goal
        : Number(fuelingPlan?.dailyTotals?.carbs || 0) || windowCarbs || goal
      // What the day has left for new meals, or undefined when it has no target to share out.
      let remainingCarbs =
        hasLockedGoal || dayTargetCarbs > 0
          ? dayTargetCarbs - dayActualCarbs - this.assignedCarbs(dayMeals, windows, loggedItems)
          : undefined
      const foodAround = await this.loadFoodAround(userId, day, timezone, windows, readRow)
      let fullTargetContext: any | null = null

      // Windows already chosen for this day, so the same template is not proposed twice.
      const usedTemplateIds = new Set<string>()

      const openWindows = windows.flatMap((window) => {
        if (isWindowOver(window) || mealOfWindow(dayMeals, window, windows)) return []
        // Only fluid is planned where the target is zero.
        if (window.targetCarbs != null && Number(window.targetCarbs) <= 0) return []
        const eaten = foodAround.eatenFor(window)
        const target = toFiniteNumber(window.targetCarbs)
        if (target > 0 && eaten >= target) return []
        if (isCarbTargetCovered(target, target - eaten)) return []
        return [{ window, eaten, wanted: withOpenTargets(window, eaten) }]
      })
      let openCarbs = openWindows.reduce(
        (sum, { wanted }) => sum + Number(wanted.targetCarbs || 0),
        0
      )

      for (const { window, eaten, wanted } of openWindows) {
        if (remainingCarbs !== undefined && remainingCarbs <= 0) break
        // When less is left than the open windows need, each gets its part, not the first ones all.
        const windowTarget = Number(wanted.targetCarbs || 0)
        const share =
          remainingCarbs !== undefined && windowTarget > 0
            ? Math.min(windowTarget, (remainingCarbs * windowTarget) / openCarbs)
            : remainingCarbs
        openCarbs -= windowTarget

        let targetContext: any = {}
        if (!Number(wanted.targetCarbs)) {
          fullTargetContext ??= await metabolicService.getMealTargetContext(userId, day)
          targetContext = fullTargetContext
        }
        const pickWithin = (carbs: number | undefined) =>
          pick(
            wanted,
            carbs === undefined
              ? targetContext
              : {
                  ...targetContext,
                  dailyCarbStatus: {
                    actual: Math.round(dayActualCarbs),
                    target: Math.round(dayTargetCarbs),
                    remaining: Math.round(carbs),
                    reached: false
                  }
                }
          )

        let catalogOptions = await pickWithin(share)
        // A part can be too small for any meal. One proper meal is then better than none at all.
        if (catalogOptions.length === 0 && share !== remainingCarbs) {
          catalogOptions = await pickWithin(remainingCarbs)
        }

        // Prefer the best-scoring option this day has not already used. Rotation is per-day only;
        // the same meal can still recur across the week.
        const selectedOption =
          catalogOptions.find((option: any) => option?.id && !usedTemplateIds.has(option.id)) ||
          catalogOptions[0]
        if (!selectedOption) continue
        if (selectedOption.id) usedTemplateIds.add(selectedOption.id)
        if (remainingCarbs !== undefined) {
          remainingCarbs -= Number(selectedOption.totals?.carbs || 0)
        }

        const created = {
          planId: plan.id,
          date: day,
          windowType: this.freeWindowKey(window, resolveWindowKey(window), dayMeals, windows),
          scheduledAt: new Date(window.startTime),
          status: 'PLANNED',
          targetJson: this.buildTargetJson(window, selectedOption.totals),
          mealJson: {
            ...generatedMealJson(selectedOption),
            ...withEarlierFood(undefined, foodAround.foodFor(window)),
            ...(eaten > 0 && { earlierCarbs: eaten })
          }
        }
        dayMeals.push(created)
        pendingCreates.push(created)
      }

      daySummaries.push({
        ...daySummaryOf(dateKey, fuelingPlan),
        ...(dayNutrition?.isManualLock && { isManualLock: true })
      })
    }

    // Insert only: a meal locked into this window while the catalog was being read stays.
    if (pendingCreates.length > 0) {
      await prisma.nutritionPlanMeal.createMany({
        data: pendingCreates,
        skipDuplicates: true
      })
      for (const meal of pendingCreates) createdDays.add(toDateKey(meal.date))
    }
    // Food can already be logged for a window that is still open, also on the day before it.
    const reconcileCreatedDays = async () => {
      for (const dateKey of createdDays) {
        await this.reconcileAfterChange(userId, toDayStartUtc(dateKey))
      }
    }

    // A sub-range regeneration must not wipe the summary of the untouched days. Each plan
    // keeps only the summaries of days inside its own week.
    for (const weekPlan of plansByWeekStart.values()) {
      const weekStartKey = toDateKey(weekPlan.startDate)
      const weekEndKey = toDateKey(this.getWeekEndUtc(weekPlan.startDate))
      const weekSummaries = daySummaries.filter(
        (entry) => entry.date >= weekStartKey && entry.date <= weekEndKey
      )
      const saved = await this.saveDaySummaries(weekPlan.id, weekSummaries, {
        endDate: this.getWeekEndUtc(weekPlan.startDate),
        madeFrom: weekPlan.updatedAt
      })
      if (!saved) {
        if (attempt === WRITE_ATTEMPTS) {
          await reconcileCreatedDays()
          throw mealChangedError()
        }
        return this.generateDraftPlan(userId, startDate, endDate, attempt + 1, createdDays)
      }
    }

    await reconcileCreatedDays()
    for (const dateKey of nutritionByDate.keys()) {
      const day = toDayStartUtc(dateKey)
      try {
        await this.syncNutritionLocksForDate(userId, day)
      } catch (error) {
        console.error('[nutritionPlanService] could not mark the drafted meals', error)
      }
    }

    return this.getPlanForRange(userId, rangeStart, rangeEndInclusive)
  },

  /** Carbohydrate that the saved meals of a day take from its target, besides the logged food. */
  assignedCarbs(dayMeals: any[], windows: any[], loggedItems: any[]) {
    const windowOf = (meal: any) =>
      windows.find((entry) => mealBelongsToWindow(meal, entry, windows))
    return dayMeals.reduce(
      (sum, meal) => {
        if (!this.isWindowMealActive(meal)) return sum
        // Food that was logged for the meal is counted with the intake of the day, and a ticked
        // off meal with those above.
        if (meal.actualNutritionItemId || meal.mealJson?.isLogged) return sum
        if (String(meal.status || '').toUpperCase() === 'DONE') return sum
        const window = windowOf(meal)
        // The meal of a removed session must not take the place of a current one.
        if (!window || isWindowOver(window)) return sum
        // What was eaten of it already is counted with the intake of the day.
        const food = foodOfPlannedMeal(meal, window, loggedItems, windows)
        const carbs = toFiniteNumber(meal.mealJson?.totals?.carbs)
        return sum + carbs * openShareOfPlannedMeal(meal, food)
      },
      carbsTickedOff(dayMeals, windowOf, loggedItems, windows)
    )
  },

  /** Reads the food records of days, each one once. */
  cachedNutritionReader(userId: string) {
    const rows = new Map<string, Promise<any>>()
    return (day: Date): Promise<any> => {
      const key = toDateKey(day)
      if (!rows.has(key)) rows.set(key, nutritionRepository.getByDate(userId, day) as Promise<any>)
      return rows.get(key)!
    }
  },

  /**
   * What was already eaten for the windows of a day, also shortly before or after midnight, read
   * as for the progress of the windows.
   */
  async loadFoodAround(
    userId: string,
    date: Date,
    timezone: string,
    windows: any[],
    cachedReader?: (day: Date) => Promise<any>
  ) {
    const readRow = cachedReader ?? this.cachedNutritionReader(userId)
    const [own, ...others] = await Promise.all(
      [0, -1, 1].map(async (offset) => {
        const day = addUtcDays(date, offset)
        const row = await readRow(day)
        return {
          windows: (row?.fuelingPlan?.windows ?? []) as any[],
          items: this.buildLoggedItems(row, timezone, day)
        }
      })
    )
    const nearbyWindows = [...windows, ...others.flatMap((day) => day.windows)]
    // A slot takes food of its own day only, a window around a session also of the days beside it.
    const itemsFor = (window: any) =>
      window.type === 'DAILY_BASE' ? own!.items : [own!, ...others].flatMap((day) => day.items)

    return {
      /** The logged items that a meal saved for this window now could be taken to hold. */
      foodFor: (window: any) =>
        foodOfPlannedMeal({}, window, itemsFor(window), windows, nearbyWindows),
      /** Carbohydrate logged for the window, or ticked off with its saved meals. */
      eatenFor: (window: any, meals: any[] = []) =>
        carbsLoggedFor(window, itemsFor(window), windows, nearbyWindows) +
        carbsTickedOff(meals, () => window, itemsFor(window), windows, nearbyWindows)
    }
  },

  buildLoggedItems(stored: any, timezone: string, date: Date) {
    const mealTypes = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
    // With the amounts that the day total counts, where the notes about them were read
    const nutrition = stored?.rawJson ? withStatedAmounts(stored) : stored
    return mealTypes.flatMap((mealType) => {
      const items = Array.isArray(nutrition?.[mealType]) ? nutrition[mealType] : []
      return items.map((item: any) => ({
        ...item,
        mealType,
        at: loggedAtOnDay(item, timezone, date)
      }))
    })
  },

  matchLoggedItemToPlanMeal(
    planMeal: any,
    windows: any[],
    loggedItems: any[],
    usedIds: Set<string>,
    /** Also those of the days before and after, for a window around midnight. */
    nearbyWindows: any[] = windows
  ) {
    const relevantWindow = windows.find((window) =>
      this.matchPlanMealToWindow(planMeal, window, windows)
    )
    if (!relevantWindow) return null

    const start = parseDateTimeInTimezone(relevantWindow.startTime, 'UTC')
    const end = parseDateTimeInTimezone(relevantWindow.endTime, 'UTC')
    if (!start || !end) return null

    const food = foodOfPlannedMeal(
      planMeal,
      relevantWindow,
      loggedItems.filter((item) => !usedIds.has(item?.id)),
      windows,
      nearbyWindows
    )
    return isPlannedMealEaten(planMeal, food) ? food[0] : null
  },

  /** The food and the windows of one day, with its saved meals. */
  readPlanDay(day: Date, dayNutrition: any, plans: any[], timezone: string) {
    const dateKey = toDateKey(day)
    const plan = plans.find((entry) => entry.startDate <= day && entry.endDate >= day)
    const meals: any[] = (plan?.meals || []).filter((meal: any) => toDateKey(meal.date) === dateKey)
    const stored = dayNutrition?.fuelingPlan?.windows
    const summary = summaryDaysOf(plan?.summaryJson).find((entry) => entry.date === dateKey)
    const windows: any[] =
      Array.isArray(stored) && stored.length > 0
        ? stored
        : Array.isArray(summary?.fuelingPlan?.windows)
          ? summary.fuelingPlan.windows
          : []
    const loggedItems = this.buildLoggedItems(dayNutrition, timezone, day)
    return { date: day, dateKey, nutrition: dayNutrition, meals, windows, loggedItems }
  },

  /** For each of these saved meals, by id, its window and what was logged for it so far. */
  async loadFoodOfMeals(userId: string, meals: any[], timezone: string) {
    const result = new Map<string, { window: any; food: any[] }>()
    if (meals.length === 0) return result

    const times = meals.map((meal) => toDayStartUtc(meal.date).getTime())
    const from = addUtcDays(new Date(Math.min(...times)), -1)
    const to = addUtcDays(new Date(Math.max(...times)), 1)
    const [rows, plans] = await Promise.all([
      nutritionRepository.getForUser(userId, { startDate: from, endDate: to }),
      prisma.nutritionPlan.findMany({
        where: { userId, startDate: { lte: to }, endDate: { gte: from } },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }]
      })
    ])
    const readDay = (date: Date) => {
      const row = (rows || []).find((entry) => toDateKey(entry.date) === toDateKey(date))
      return this.readPlanDay(date, row, plans || [], timezone)
    }

    for (const meal of meals) {
      const date = toDayStartUtc(meal.date)
      const own = readDay(date)
      const window = own.windows.find((entry) => mealBelongsToWindow(meal, entry, own.windows))
      if (!window) continue

      const days = [own, readDay(addUtcDays(date, -1)), readDay(addUtcDays(date, 1))]
      const items = isWorkoutMeal(meal) ? days.flatMap((day) => day.loggedItems) : own.loggedItems
      const nearbyWindows = days.flatMap((day) => day.windows)
      result.set(meal.id, {
        window,
        food: foodOfPlannedMeal(meal, window, items, own.windows, nearbyWindows)
      })
    }
    return result
  },

  /** The food that was eaten for a meal before another one takes its place. */
  async earlierFood(
    userId: string,
    meal: any,
    timezone: string,
    isSameMeal = false
  ): Promise<ReturnType<typeof withEarlierFood>> {
    // Food for a part of the meal leaves it PLANNED
    const status = String(meal.status || '').toUpperCase()
    if (isSameMeal || !['DONE', 'PLANNED'].includes(status)) {
      return withEarlierFood(meal.mealJson, [])
    }

    const food = (await this.loadFoodOfMeals(userId, [meal], timezone)).get(meal.id)?.food ?? []
    return withEarlierFood(meal.mealJson, food, [meal.actualNutritionItemId])
  },

  /**
   * What stays of the eaten meals when another takes this one's place: the food logged for them,
   * and the carbohydrate of those that were only ticked off.
   */
  async eatenBeforeReplacing(
    userId: string,
    meal: any,
    timezone: string,
    isSameMeal = false
  ): Promise<ReturnType<typeof withEarlierFood> & { eatenBefore?: { carbs: number; meal: any } }> {
    const mealJson = meal.mealJson || {}
    const isTickedOff =
      String(meal.status || '').toUpperCase() === 'DONE' &&
      !meal.actualNutritionItemId &&
      !mealJson.isLogged
    // A ticked off meal that is chosen again is a second portion.
    const keepsFood = isSameMeal && !isTickedOff
    const earlierFood = await this.earlierFood(userId, meal, timezone, keepsFood)
    let eatenBefore = mealJson.eatenBefore
    if (isTickedOff || (eatenBefore && !keepsFood)) {
      const isSkipped = String(meal.status || '').toUpperCase() === 'SKIPPED'
      const food = isSkipped
        ? []
        : ((await this.loadFoodOfMeals(userId, [meal], timezone)).get(meal.id)?.food ?? [])
      const open = toFiniteNumber(mealJson.totals?.carbs) * openShareOfPlannedMeal(meal, food)
      eatenBefore = {
        carbs: tickedOffBefore(meal, food) + (isTickedOff ? open : 0),
        meal: isTickedOff ? mealJson : eatenBefore.meal
      }
    }
    return {
      ...earlierFood,
      ...(eatenBefore && { eatenBefore })
    }
  },

  /**
   * Matches the planned meals with the food of a day. A window around midnight also takes food of
   * the day before or after, so the meals of those days whose window reaches into this one are
   * matched with it.
   */
  async reconcileLoggedMealsForDate(
    userId: string,
    date: Date | string,
    timezone?: string,
    attempt = 1
  ): Promise<any[]> {
    const dayStartUtc = toDayStartUtc(date)
    const resolvedTimezone = timezone || (await getUserTimezone(userId))
    const previous = addUtcDays(dayStartUtc, -1)
    const next = addUtcDays(dayStartUtc, 1)

    const [nutrition, plans] = await Promise.all([
      nutritionRepository.getByDate(userId, dayStartUtc),
      prisma.nutritionPlan.findMany({
        where: {
          userId,
          startDate: { lte: next },
          endDate: { gte: previous }
        },
        include: {
          meals: {
            where: { date: { gte: previous, lte: next } },
            orderBy: { scheduledAt: 'asc' }
          }
        },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }]
      })
    ])

    const readDay = (day: Date, dayNutrition: any) =>
      this.readPlanDay(day, dayNutrition, plans, resolvedTimezone)
    type Day = ReturnType<typeof readDay>

    /** Whether the window of a workout meal is open on this local day. */
    const reachesInto = (meal: any, from: Day, dateKey: string) => {
      if (!isWorkoutMeal(meal)) return false
      const window = from.windows.find((entry) => mealBelongsToWindow(meal, entry, from.windows))
      const start = new Date(window?.startTime)
      const end = new Date(window?.endTime)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false
      return (
        getTimestampDateKey(start, resolvedTimezone) <= dateKey &&
        getTimestampDateKey(new Date(end.getTime() - 1), resolvedTimezone) >= dateKey
      )
    }

    const own = readDay(dayStartUtc, nutrition)
    const nearby: Day[] = []
    for (const day of [previous, next]) {
      const isNeeded =
        own.meals.some((meal) => reachesInto(meal, own, toDateKey(day))) ||
        readDay(day, null).meals.some(isWorkoutMeal)
      if (isNeeded) nearby.push(readDay(day, await nutritionRepository.getByDate(userId, day)))
    }

    const candidates = [
      ...own.meals.map((meal) => ({ meal, day: own })),
      ...nearby.flatMap((day) =>
        day.meals
          .filter((meal) => reachesInto(meal, day, own.dateKey))
          .map((meal) => ({ meal, day }))
      )
    ].filter(({ meal, day }) =>
      // Without a record of the food there is nothing to compare the meal with.
      [own, ...nearby].some(
        (other) => other.nutrition && (other === day || reachesInto(meal, day, other.dateKey))
      )
    )

    const nearbyItems = [own, ...nearby].flatMap((day) => day.loggedItems)
    const nearbyWindows = [own, ...nearby].flatMap((day) => day.windows)
    // Food that already counts for another meal of the days around.
    const usedIds = new Set<string>(
      nearby
        .flatMap((day) => day.meals)
        .filter((meal) => !candidates.some((candidate) => candidate.meal === meal))
        .flatMap((meal) => meal.actualNutritionItemId || [])
    )
    const updates: Array<Promise<{ meal: any; day: Day; saved: boolean }>> = []

    for (const { meal, day } of candidates) {
      const { windows } = day
      const update = (data: any) =>
        updates.push(updateMealIfUnchanged(meal, data).then((saved) => ({ meal, day, saved })))
      if (String(meal.status || '').toUpperCase() === 'SKIPPED') continue

      const mealJson = (meal.mealJson as any) || {}
      const automaticallyLogged = Boolean(meal.actualNutritionItemId || mealJson.isLogged)
      // Explicit completion without intake linkage must not become automatic.
      if (String(meal.status || '').toUpperCase() === 'DONE' && !automaticallyLogged) continue

      const matched = this.matchLoggedItemToPlanMeal(
        meal,
        windows,
        isWorkoutMeal(meal) ? nearbyItems : day.loggedItems,
        usedIds,
        nearbyWindows
      )
      if (!matched) {
        // A meal saved for another session than the one now under its key keeps its state.
        const type = String(meal.windowType).split(/[#:]/)[0]
        const savedForAnotherSession =
          !windows.some((window: any) => mealBelongsToWindow(meal, window, windows)) &&
          windows.some(
            (window: any) =>
              window.type === type && !mealMatchesWindowSession(meal, window, windows)
          )
        if (!automaticallyLogged || savedForAnotherSession) continue
        update({
          status: mealJson.completedAt ? 'DONE' : 'PLANNED',
          actualNutritionItemId: null,
          mealJson: { ...mealJson, isLogged: false, loggedAt: null },
          updatedAt: new Date()
        })
        continue
      }

      usedIds.add(matched.id)
      const loggedAt = matched.logged_at || matched.date || null
      if (
        meal.status === 'DONE' &&
        meal.actualNutritionItemId === matched.id &&
        mealJson.isLogged === true &&
        mealJson.loggedAt === loggedAt
      )
        continue
      update({
        status: 'DONE',
        actualNutritionItemId: matched.id,
        mealJson: { ...mealJson, isLogged: true, loggedAt },
        updatedAt: new Date()
      })
    }

    if (updates.length === 0) return []

    const results = await Promise.all(updates)
    // A meal that changed since it was read is matched again as it is now.
    if (results.some(({ saved }) => !saved) && attempt < WRITE_ATTEMPTS) {
      await this.reconcileLoggedMealsForDate(userId, dayStartUtc, resolvedTimezone, attempt + 1)
    }
    for (const day of new Set(results.map((result) => result.day))) {
      await this.syncNutritionLocksForDate(userId, day.date)
    }
    return results.filter(({ saved }) => saved).map(({ meal }) => meal)
  },

  /** Matches the planned meals with the food of a day after it changed. Never throws. */
  async reconcileAfterChange(userId: string, date: Date, timezone?: string) {
    try {
      await this.reconcileLoggedMealsForDate(userId, date, timezone)
    } catch (error) {
      console.error('[nutritionPlanService] could not reconcile the planned meals', error)
    }
  },

  /**
   * Applies what the athlete did to the meal they saw: `payload.mealTitle`, or the one read first.
   * A write that comes in between is retried while it is still that meal, else it is a conflict.
   * A new meal starts as planned and an unlocked one is gone, so for these the status must stay the
   * same, too, and for every action it must be `payload.mealStatus` or already the wanted one.
   * `payload.mealSavedAt` tells two portions with the same title apart.
   */
  async updatePlanMealStatus(
    userId: string,
    mealId: string,
    action: PlanMealAction,
    payload?: {
      meal?: any
      mealTitle?: string
      mealStatus?: string
      mealSavedAt?: string | null
    }
  ) {
    if (action === 'replace' && !payload?.meal) {
      throw new Error('Meal is required for replace action')
    }
    let expectedTitle = payload?.mealTitle
    let expectedStatus = payload?.mealStatus?.toUpperCase()
    let expectedSavedAt = payload?.mealSavedAt

    for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt++) {
      const existing = await prisma.nutritionPlanMeal.findUnique({
        where: { id: mealId },
        include: {
          plan: true
        }
      })

      if (!existing || existing.plan.userId !== userId) {
        throw new Error('Planned meal not found')
      }
      const mealJson = (existing.mealJson as any) || {}
      const title = String(mealJson.title || '')
      expectedTitle ??= title
      if (expectedSavedAt === undefined) expectedSavedAt = savedAtOf(existing)
      if (title !== expectedTitle || savedAtOf(existing) !== expectedSavedAt) {
        throw mealChangedError()
      }
      const status = String(existing.status || 'PLANNED').toUpperCase()
      if (action === 'replace' || action === 'unlock') expectedStatus ??= status
      const isAlreadyDone =
        (action === 'complete' && status === 'DONE') || (action === 'skip' && status === 'SKIPPED')
      if (expectedStatus && status !== expectedStatus && !isAlreadyDone) throw mealChangedError()

      if (action === 'unlock') {
        // Unlocking a meal that took the place of a ticked off one brings that one back.
        const eaten = mealJson.eatenBefore?.meal
        const removed = eaten
          ? await updateMealIfUnchanged(existing, {
              status: 'DONE',
              mealJson: eaten,
              actualNutritionItemId: null,
              updatedAt: new Date()
            })
          : await deleteMealIfUnchanged(existing)
        if (!removed) continue
        await this.syncNutritionLocksForDate(userId, existing.date)
        return { success: true, action, mealId }
      }

      const { plan, ...meal } = existing
      const now = new Date()
      const eaten =
        action === 'replace'
          ? await this.eatenBeforeReplacing(userId, existing, await getUserTimezone(userId))
          : {}
      const saved = await updateMealIfUnchanged(
        meal,
        action === 'replace'
          ? {
              // Only the food changes: the meal keeps the session, target and time it was saved for.
              mealJson: {
                ...this.normalizeMealPayload(payload!.meal),
                ...eaten,
                allocation: {
                  ratio: 1,
                  splitAcrossWindows: false,
                  normalizedWindowType: existing.windowType
                }
              },
              status: 'PLANNED',
              actualNutritionItemId: null,
              updatedAt: now
            }
          : {
              status: action === 'complete' ? 'DONE' : 'SKIPPED',
              mealJson: {
                ...mealJson,
                [action === 'complete' ? 'completedAt' : 'skippedAt']: now.toISOString()
              },
              updatedAt: now
            }
      )
      if (!saved) continue

      await this.syncNutritionLocksForDate(userId, existing.date)
      if (action === 'replace') await this.reconcileLoggedMealsForDate(userId, existing.date)
      return meal
    }

    throw mealChangedError()
  },

  /** What to buy for the meals of the coming hours. */
  async getGroceryListForHours(userId: string, hours: number) {
    const timezone = await getUserTimezone(userId)
    const from = new Date()
    const to = new Date(from.getTime() + hours * 60 * 60 * 1000)
    const start = toDayStartUtc(getTimestampDateKey(from, timezone))
    const end = toDayEndUtc(getTimestampDateKey(to, timezone))
    return {
      start: from,
      end: to,
      ...(await this.getGroceryList(userId, start, end, { from, to }))
    }
  },

  async getGroceryList(
    userId: string,
    startDate: Date,
    endDate: Date,
    hours?: { from: Date; to: Date }
  ) {
    const plan = await this.getPlanForRange(userId, startDate, endDate)
    if (!plan) {
      return {
        items: [],
        excludedMeals: [],
        totals: { ingredients: 0, meals: 0 }
      }
    }

    const openMeals = (plan.meals || []).filter((meal: any) => {
      const status = String(meal.status || '').toUpperCase()
      if (['SKIPPED', 'REPLACED', 'DONE'].includes(status)) return false
      return Array.isArray(meal.mealJson?.ingredients) && meal.mealJson.ingredients.length > 0
    })
    const foodOfMeals = await this.loadFoodOfMeals(userId, openMeals, await getUserTimezone(userId))
    const mealsWithIngredients = openMeals.filter((meal: any) => {
      if (!hours) return true
      let at = new Date(meal.scheduledAt)
      // UTC midnight of its day stands for "time unknown", but it is also a time of day in Asia,
      // Australia and America. The window of the meal tells which.
      if (at.getTime() === toDayStartUtc(meal.date).getTime()) {
        const window = foodOfMeals.get(meal.id)?.window
        if (!window?.startTime) return true
        at = new Date(window.startTime)
      }
      return at >= hours.from && at < hours.to
    })

    // getPlanForRange marks the meals that name a food the athlete excludes today
    const eligibleMeals = mealsWithIngredients.filter(
      (meal: any) => !meal.mealJson.namesExcludedFood
    )
    const excludedMeals = mealsWithIngredients
      .filter((meal: any) => meal.mealJson.namesExcludedFood)
      .map((meal: any) => ({
        mealId: meal.id,
        date: meal.eatingDate,
        title: meal.mealJson.title || 'Meal'
      }))

    const grouped = new Map<string, any>()
    // Every part of a split recipe lists it in full, so a written amount counts once per recipe.
    const countedInWords = new Set<string>()

    for (const meal of eligibleMeals) {
      // Ingredients retain the full recipe at persistence time. Apply only this row's
      // saved share; excluded sibling rows must not redistribute their allocation.
      const openShare = openShareOfPlannedMeal(meal, foodOfMeals.get(meal.id)?.food ?? [])
      const allocationRatio = mealShare(meal.mealJson) * openShare
      for (const [index, ingredient] of (meal.mealJson.ingredients as any[]).entries()) {
        const name = normalizeIngredientName(ingredient?.item || ingredient?.name)
        const unit = String(ingredient?.unit || '').trim()
        if (!name) continue

        const key = `${name.toLowerCase()}|${unit.toLowerCase()}`
        // Ingredients come from AI-generated mealJson, so a quantity of 'two' is possible.
        // `Number(x || 0)` guards null but not that, and a single NaN propagates through every
        // later `+=` for the ingredient - the whole aggregated row renders as NaN.
        const amount = parseQuantity(ingredient?.quantity, unit)
        const quantity = (amount ?? 0) * allocationRatio
        let written =
          amount === null && allocationRatio > 0 ? String(ingredient?.quantity ?? '').trim() : ''
        if (written && meal.mealJson?.allocation?.splitAcrossWindows) {
          // The parts share the day they were planned for, but one can be eaten the evening before.
          const part = JSON.stringify([toDateKey(meal.date), meal.mealJson.title, index, written])
          if (countedInWords.has(part)) written = ''
          countedInWords.add(part)
        }
        const existing = grouped.get(key)

        if (!existing) {
          grouped.set(key, {
            ingredient: name,
            quantity,
            ...(written && { writtenQuantities: [written] }),
            unit,
            category: ingredient?.category || null,
            sourceMeals: [
              {
                date: meal.eatingDate,
                title: meal.mealJson?.title || 'Meal'
              }
            ]
          })
          continue
        }

        existing.quantity += quantity
        if (written) (existing.writtenQuantities ??= []).push(written)
        existing.sourceMeals.push({
          date: meal.eatingDate,
          title: meal.mealJson?.title || 'Meal'
        })
      }
    }

    const items = Array.from(grouped.values()).sort((a, b) =>
      String(a.ingredient).localeCompare(String(b.ingredient))
    )

    return {
      items,
      /** Left out of `items`, because they name a food the athlete now excludes. */
      excludedMeals,
      totals: {
        ingredients: items.length,
        meals: eligibleMeals.length
      }
    }
  }
}

import { isHydrationLikeItem } from '../nutrition/totals'
import { mealTypeForSlotName } from '../nutrition/meal-pattern'
import { createError } from 'h3'
import { loadMealMarker } from '../nutrition/excluded-meals'
import { prisma } from '../db'
import { getTimestampDateKey, getUserTimezone, parseDateTimeInTimezone } from '../date'
import { eatingDateKey } from '../nutrition/eating-day'
import { creditedWindow } from '../nutrition/logged-window'
import { mealShare, parseQuantity } from '../../../shared/meal-share'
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
import { mealRecommendationService } from './mealRecommendationService'

type WindowAssignment = {
  windowType: string
  /** Stable per-day identity, e.g. `PRE_WORKOUT#2`. Falls back to the window type when absent. */
  windowKey?: string
  slotName?: string
  label?: string
  targetCarbs?: number
  targetProtein?: number
  targetKcal?: number
}

type PlanMealAction = 'complete' | 'skip' | 'unlock' | 'replace'

type MealPicker = (window: any, targetContext?: any) => Promise<any[]>

/** The longest range that one draft can cover. */
const MAX_DRAFT_DAYS = 31

const WRITE_ATTEMPTS = 3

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

/** How well a slot fits a logged item by its name; 0 when it is the slot of another meal. */
function slotFit(window: any, item: any) {
  const key = String(window.windowKey || dailyBaseWindowKey(window.slotName || window.label))
  const slug = key.split(':')[1] || ''
  const name = String(window.slotName || slug.replace(/-/g, ' ')).toLowerCase()
  const itemName = String(item.name || '')
    .trim()
    .toLowerCase()
  if (name && [name, slug.replace(/-/g, ' ')].some((slot) => itemName.startsWith(`[${slot}]`))) {
    return 3
  }

  // The logged meal is one of the plural Nutrition arrays ('snacks'), slots are singular ('snack').
  const mealType = String(item.mealType || '').toLowerCase()
  const slotMealType = mealTypeForSlotName(name)
  // "After dinner snack" is a snack: a dinner does not fit it because its name mentions one.
  if (slotMealType) return slotMealType === mealType ? 2 : 0
  if (mealType && slug.includes(mealType.replace(/s$/, ''))) return 2
  // Athletes name slots in their own words. A name that tells no meal leaves it to the time.
  return 1
}

/**
 * The one daily slot that a logged item belongs to. A slot of the meal the athlete chose wins over
 * the time of the item. Else it is, of those open at its time, the one whose name fits best, and of
 * equal ones the one that started last.
 */
function slotOfLoggedItem(windows: any[], item: any) {
  const startOf = (window: any) => new Date(window.startTime).getTime()
  const distance = (window: any) =>
    Math.max(startOf(window) - item.at, item.at - new Date(window.endTime).getTime(), 0)
  const daily = windows.filter((window) => window?.type === 'DAILY_BASE')
  const ofChosenMeal =
    item.mealType === 'snacks' ? [] : daily.filter((window) => slotFit(window, item) >= 2)

  return (ofChosenMeal.length ? ofChosenMeal : daily.filter((window) => distance(window) === 0))
    .map((window) => ({ window, fit: slotFit(window, item) }))
    .filter(({ fit }) => fit > 0)
    .sort(
      (a, b) =>
        b.fit - a.fit ||
        distance(a.window) - distance(b.window) ||
        startOf(b.window) - startOf(a.window)
    )[0]?.window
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
    const normalizedTotals = {
      carbs: toFiniteNumber(meal?.totals?.carbs ?? meal?.carbs),
      protein: toFiniteNumber(meal?.totals?.protein ?? meal?.protein),
      kcal: toFiniteNumber(
        meal?.totals?.kcal ?? meal?.totals?.calories ?? meal?.kcal ?? meal?.calories
      ),
      fat: toFiniteNumber(meal?.totals?.fat ?? meal?.fat)
    }

    // These say that the draft picked the meal; one that is saved here was chosen.
    const { autoGenerated, generatedFrom, ...chosen } = meal || {}

    return {
      ...chosen,
      ...(Array.isArray(meal?.ingredients) && {
        ingredients: meal.ingredients.map((ingredient: any) =>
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
      totals: normalizedTotals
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

      const scheduledAt = new Date(window.startTime)
      const isMoved = new Date(meal.scheduledAt).getTime() !== scheduledAt.getTime()
      const targetJson = this.buildTargetJson(window, meal.mealJson?.totals)
      if (hasSameTargets(meal.targetJson, targetJson)) {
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
      const options = await pick(window)
      const option = options.find((entry: any) => entry?.id === meal.mealJson.id) || options[0]
      // Without a meal that fits, the old targets stay, so that the next time tries again.
      if (option) {
        const mealJson = generatedMealJson(option)
        await updateMealIfUnchanged(meal, { targetJson, scheduledAt, mealJson })
      } else if (isMoved) {
        await updateMealIfUnchanged(meal, { scheduledAt })
      }
    }

    for (const meal of dayMeals()) {
      if (!assigned.has(meal) && isUntouchedGeneratedMeal(meal) && isAhead(meal)) await remove(meal)
    }
  },

  /** Writes days into the summary of a weekly plan; the other days stay as they are stored. */
  async saveDaySummaries(planId: string, entries: any[], draft?: { endDate: Date }) {
    for (let attempt = 1; ; attempt++) {
      const stored = await prisma.nutritionPlan.findFirst({
        where: { id: planId },
        select: { summaryJson: true, updatedAt: true }
      })
      if (!stored) return

      const days = [
        ...summaryDaysOf(stored.summaryJson).filter(
          (day) => !entries.some((entry) => entry.date === day.date)
        ),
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
            updatedAt: new Date()
          }
        })
        return
      } catch (error) {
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
      athlete: { weightKg: effectiveWeight.value || 75 }
    }

    return (window, targetContext = {}) =>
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
            (new Date(window.endTime).getTime() - new Date(window.startTime).getTime()) / 3_600_000
        },
        templates
      )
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
      const fuelingPlan = {
        ...stored,
        windows: this.markSavedMeals(
          Array.isArray(stored.windows) ? stored.windows : [],
          plan.meals || []
        )
      }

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
        const eatingDate = eatingDateKey(meal.windowType, meal.scheduledAt, dateKey, timezone)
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
      ) ?? (mergedMealsMap.size > 0 ? readPlans[0] : undefined)
    if (!primary) return null

    const meals = Array.from(mergedMealsMap.values()).sort(
      (a: any, b: any) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
    )
    const markMeal = meals.length ? await loadMealMarker(userId) : null

    return {
      ...primary,
      summaryJson: this.mergeSummaries(readPlans, primary, startKey, endKey, timezone),
      meals: markMeal
        ? meals.map((meal: any) => ({ ...meal, mealJson: markMeal(meal.mealJson) }))
        : meals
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
    for (const [date, day] of stored) {
      for (const window of day.fuelingPlan?.windows ?? []) {
        const eatingDate = eatingDateKey(window.type, window.startTime, date, timezone)
        const windows = windowsByDay.get(eatingDate) ?? []
        windows.push(eatingDate === date ? window : { ...window, planDate: date })
        windowsByDay.set(eatingDate, windows)
      }
    }

    const days = [...new Set([...stored.keys(), ...windowsByDay.keys()])]
      .filter((date) => date >= startKey && date <= endKey)
      .sort()
      .map((date) => {
        const day = stored.get(date) ?? { date }
        if (!day.fuelingPlan && !windowsByDay.has(date)) return day
        return {
          ...day,
          fuelingPlan: { ...day.fuelingPlan, windows: windowsByDay.get(date) ?? [] }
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

  async lockMeal(
    userId: string,
    date: Date | string,
    windowType: string,
    meal: any,
    slotName?: string,
    options?: {
      windowAssignments?: WindowAssignment[]
      windowKey?: string
    }
  ) {
    const timezone = await getUserTimezone(userId)
    const dayStartUtc = toDayStartUtc(date)
    const rawAssignments =
      Array.isArray(options?.windowAssignments) && options.windowAssignments.length > 0
        ? options.windowAssignments
        : [{ windowType, slotName, windowKey: options?.windowKey }]

    const nutrition = await prisma.nutrition.findUnique({
      where: { userId_date: { userId, date: dayStartUtc } }
    })
    let dayPlan = nutrition?.fuelingPlan as any
    let dayWindows: any[] = Array.isArray(dayPlan?.windows) ? dayPlan.windows : []
    let isLivePlan = false
    const findWindow = (key: string) =>
      dayWindows.find((window) => resolveWindowKey(window) === key) ||
      // A bare type addresses the first window of that type, but no meal slot in particular.
      dayWindows.find((window) => window.type === key && key !== 'DAILY_BASE')

    const resolved: Array<WindowAssignment & { key: string; window?: any }> = []
    for (const assignment of rawAssignments) {
      const key = this.normalizeWindowType(
        assignment.windowType,
        assignment.slotName,
        assignment.label,
        assignment.windowKey
      )
      const findOwn = () => {
        if (key !== 'DAILY_BASE') return findWindow(key)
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

      const windowKey = window ? resolveWindowKey(window) : key
      if (resolved.some((other) => other.key === windowKey)) continue
      resolved.push({ ...assignment, key: windowKey, window })
    }

    const plan = await this.getOrCreateWeeklyPlan(userId, dayStartUtc, 'ACTIVE')
    const dateKey = toDateKey(dayStartUtc)
    const dayMeals: any[] = (plan.meals || []).filter((meal) => toDateKey(meal.date) === dateKey)
    const normalizedMeal = this.normalizeMealPayload(meal)

    // The meal is split by the first macro that the windows have targets for, else evenly.
    const weightKey = (['targetCarbs', 'targetProtein', 'targetKcal'] as const).find(
      (key) => resolved.reduce((sum, assignment) => sum + Number(assignment[key] || 0), 0) > 0
    )
    const weights = resolved.map((assignment) =>
      weightKey ? Number(assignment[weightKey] || 0) : 1
    )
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
      const mealJson = {
        ...normalizedMeal,
        totals,
        allocation: {
          ratio: weights[index]! / weightTotal,
          splitAcrossWindows: resolved.length > 1,
          normalizedWindowType: key
        }
      }

      // Without this, a re-lock that carries no explicit targets overwrote the window target with
      // the meal's own totals, making every target-vs-planned comparison self-referential.
      const hasExplicitTarget =
        assignment.targetCarbs != null ||
        assignment.targetProtein != null ||
        assignment.targetKcal != null
      const plannedWorkoutIds = windowWorkoutIds(window)
      const targetJson = {
        carbs: Number(assignment.targetCarbs ?? totals.carbs ?? 0),
        protein: Number(assignment.targetProtein ?? totals.protein ?? 0),
        kcal: Number(assignment.targetKcal ?? totals.kcal ?? 0),
        ...(plannedWorkoutIds.length > 0 && { plannedWorkoutIds })
      }

      // The window's clock time, so a manually locked meal doesn't sort to midnight while
      // generated ones sit at their window start.
      const windowStart = window?.startTime ? new Date(window.startTime) : null
      const scheduledAt =
        windowStart && !Number.isNaN(windowStart.getTime()) ? windowStart : dayStartUtc

      const saved = window && mealOfWindow(dayMeals, window, dayWindows)
      if (saved) await this.adoptSlotKey(saved, window, dayMeals)
      const windowType = saved
        ? saved.windowType
        : window
          ? this.freeWindowKey(window, key, dayMeals, dayWindows)
          : key

      writes.push({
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
          ...(hasExplicitTarget
            ? { targetJson }
            : plannedWorkoutIds.length > 0
              ? { targetJson: this.buildTargetJson(window, totals) }
              : {}),
          actualNutritionItemId: null,
          updatedAt: new Date()
        }
      })
    }

    // A meal for several windows is saved for all of them or for none.
    const persistedPlanMeals: any[] =
      writes.length === 1
        ? [await prisma.nutritionPlanMeal.upsert(writes[0])]
        : await prisma.$transaction(writes.map((write) => prisma.nutritionPlanMeal.upsert(write)))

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

  async generateDraftPlan(userId: string, startDate: Date, endDate: Date) {
    // Days are enumerated at UTC midnights: eachDayOfInterval steps host-local midnights,
    // which drifts against the UTC date keys the meals are stored under whenever the server
    // does not run in UTC.
    const rangeStart = toDayStartUtc(startDate)
    const lastDay = toDayStartUtc(endDate)
    const dayCount = Math.round((lastDay.getTime() - rangeStart.getTime()) / 86_400_000) + 1
    if (dayCount > MAX_DRAFT_DAYS) {
      throw createError({
        statusCode: 400,
        message: `A nutrition plan can cover at most ${MAX_DRAFT_DAYS} days at a time.`
      })
    }
    const days = Array.from({ length: Math.max(0, dayCount) }, (_, index) =>
      addUtcDays(rangeStart, index)
    )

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

    const [pick, fuelingPlansByDay, rangeNutritionRows] = await Promise.all([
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
      const windowCarbs = windows.reduce(
        (sum, window) => sum + Math.max(0, Number(window.targetCarbs || 0)),
        0
      )
      const goal = Number(dayNutrition?.carbsGoal || 0)
      const dayTargetCarbs =
        (dayNutrition?.isManualLock && goal) ||
        Number(fuelingPlan?.dailyTotals?.carbs || 0) ||
        windowCarbs ||
        goal
      // What the day has left for new meals, or undefined when it has no target to share out.
      let remainingCarbs =
        dayTargetCarbs > 0
          ? dayTargetCarbs - dayActualCarbs - this.assignedCarbs(dayMeals, windows)
          : undefined
      let fullTargetContext: any | null = null

      // Windows already chosen for this day, so the same template is not proposed twice.
      const usedTemplateIds = new Set<string>()

      const openWindows = windows.filter(
        (window) =>
          !isWindowOver(window) &&
          !mealOfWindow(dayMeals, window, windows) &&
          // Only fluid is planned where the target is zero.
          (window.targetCarbs == null || Number(window.targetCarbs) > 0)
      )
      let openCarbs = openWindows.reduce((sum, window) => sum + Number(window.targetCarbs || 0), 0)

      for (const window of openWindows) {
        if (remainingCarbs !== undefined && remainingCarbs <= 0) break
        // When less is left than the open windows need, each gets its part, not the first ones all.
        const windowTarget = Number(window.targetCarbs || 0)
        const share =
          remainingCarbs !== undefined && windowTarget > 0
            ? Math.min(windowTarget, (remainingCarbs * windowTarget) / openCarbs)
            : remainingCarbs
        openCarbs -= windowTarget

        let targetContext: any = {}
        if (!Number(window.targetCarbs)) {
          fullTargetContext ??= await metabolicService.getMealTargetContext(userId, day)
          targetContext = fullTargetContext
        }
        const pickWithin = (carbs: number | undefined) =>
          pick(
            window,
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
          mealJson: generatedMealJson(selectedOption)
        }
        dayMeals.push(created)
        pendingCreates.push(created)
      }

      daySummaries.push(daySummaryOf(dateKey, fuelingPlan))
    }

    // Insert only: a meal locked into this window while the catalog was being read stays.
    if (pendingCreates.length > 0) {
      await prisma.nutritionPlanMeal.createMany({
        data: pendingCreates,
        skipDuplicates: true
      })
    }

    // A sub-range regeneration must not wipe the summary of the untouched days. Each plan
    // keeps only the summaries of days inside its own week.
    for (const weekPlan of plansByWeekStart.values()) {
      const weekStartKey = toDateKey(weekPlan.startDate)
      const weekEndKey = toDateKey(this.getWeekEndUtc(weekPlan.startDate))
      const weekSummaries = daySummaries.filter(
        (entry) => entry.date >= weekStartKey && entry.date <= weekEndKey
      )
      await this.saveDaySummaries(weekPlan.id, weekSummaries, {
        endDate: this.getWeekEndUtc(weekPlan.startDate)
      })
    }

    // Food of today can already be logged for a window that is still open.
    for (const dateKey of new Set(pendingCreates.map((meal) => toDateKey(meal.date)))) {
      if (nutritionByDate.has(dateKey)) {
        await this.reconcileAfterChange(userId, toDayStartUtc(dateKey))
      }
    }

    return this.getPlanForRange(userId, rangeStart, rangeEndInclusive)
  },

  /** Carbohydrate that the saved meals of a day take from its target, besides the logged food. */
  assignedCarbs(dayMeals: any[], windows: any[]) {
    return dayMeals.reduce((sum, meal) => {
      if (!this.isWindowMealActive(meal)) return sum
      // Food that was logged for the meal is counted with the intake of the day.
      if (meal.actualNutritionItemId || meal.mealJson?.isLogged) return sum
      if (String(meal.status || '').toUpperCase() !== 'DONE') {
        const window = windows.find((entry) => mealBelongsToWindow(meal, entry, windows))
        // The meal of a removed session must not take the place of a current one.
        if (!window || isWindowOver(window)) return sum
      }
      return sum + toFiniteNumber(meal.mealJson?.totals?.carbs)
    }, 0)
  },

  buildLoggedItems(nutrition: any, timezone: string, date: Date) {
    const mealTypes = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
    return mealTypes.flatMap((mealType) => {
      const items = Array.isArray(nutrition?.[mealType]) ? nutrition[mealType] : []
      return items.map((item: any) => ({
        ...item,
        mealType,
        at: parseDateTimeInTimezone(item.logged_at || item.date, timezone, date)
      }))
    })
  },

  matchLoggedItemToPlanMeal(
    planMeal: any,
    windows: any[],
    loggedItems: any[],
    usedIds: Set<string>
  ) {
    const relevantWindow = windows.find((window) =>
      this.matchPlanMealToWindow(planMeal, window, windows)
    )
    if (!relevantWindow) return null

    const start = parseDateTimeInTimezone(relevantWindow.startTime, 'UTC')
    const end = parseDateTimeInTimezone(relevantWindow.endTime, 'UTC')
    if (!start || !end) return null

    return (
      loggedItems.find((item: any) => {
        if (!item?.id || usedIds.has(item.id)) return false
        if (!(item.at instanceof Date) || Number.isNaN(item.at.getTime())) return false
        // Plain water is not a meal. A drink with nutrients in it can be one.
        const hasNutrients = ['calories', 'carbs', 'protein', 'fat'].some(
          (key) => Number(item[key]) > 0
        )
        if (!hasNutrients && isHydrationLikeItem(item)) return false

        if (relevantWindow.type === 'DAILY_BASE') {
          return slotOfLoggedItem(windows, item) === relevantWindow
        }
        return creditedWindow(windows, item.at) === relevantWindow
      }) || null
    )
  },

  async reconcileLoggedMealsForDate(
    userId: string,
    date: Date | string,
    timezone?: string,
    attempt = 1
  ): Promise<any[]> {
    const dayStartUtc = toDayStartUtc(date)
    const resolvedTimezone = timezone || (await getUserTimezone(userId))

    const [nutrition, plans] = await Promise.all([
      nutritionRepository.getByDate(userId, dayStartUtc),
      prisma.nutritionPlan.findMany({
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
        },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }]
      })
    ])

    const primaryPlan = plans[0]
    if (!nutrition || !primaryPlan) return []

    const daySummary =
      primaryPlan?.summaryJson && Array.isArray((primaryPlan.summaryJson as any)?.days)
        ? (primaryPlan.summaryJson as any).days.find(
            (entry: any) => entry.date === toDateKey(dayStartUtc)
          )
        : null
    const liveWindows = Array.isArray((nutrition.fuelingPlan as any)?.windows)
      ? (nutrition.fuelingPlan as any).windows
      : []
    const windows =
      liveWindows.length > 0
        ? liveWindows
        : Array.isArray(daySummary?.fuelingPlan?.windows)
          ? daySummary.fuelingPlan.windows
          : []
    const loggedItems = this.buildLoggedItems(nutrition, resolvedTimezone, dayStartUtc)
    const usedIds = new Set<string>()
    const updates: Array<Promise<{ meal: any; saved: boolean }>> = []
    const update = (meal: any, data: any) =>
      updates.push(updateMealIfUnchanged(meal, data).then((saved) => ({ meal, saved })))

    for (const meal of primaryPlan.meals || []) {
      if (String(meal.status || '').toUpperCase() === 'SKIPPED') continue

      const mealJson = (meal.mealJson as any) || {}
      const automaticallyLogged = Boolean(meal.actualNutritionItemId || mealJson.isLogged)
      // Explicit completion without intake linkage must not become automatic.
      if (String(meal.status || '').toUpperCase() === 'DONE' && !automaticallyLogged) continue

      const matched = this.matchLoggedItemToPlanMeal(meal, windows, loggedItems, usedIds)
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
        update(meal, {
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
      update(meal, {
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
    await this.syncNutritionLocksForDate(userId, dayStartUtc)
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
   */
  async updatePlanMealStatus(
    userId: string,
    mealId: string,
    action: PlanMealAction,
    payload?: { meal?: any; mealTitle?: string }
  ) {
    if (action === 'replace' && !payload?.meal) {
      throw new Error('Meal is required for replace action')
    }
    let expectedTitle = payload?.mealTitle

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
      if (title !== expectedTitle) throw mealChangedError()

      if (action === 'unlock') {
        if (!(await deleteMealIfUnchanged(existing))) continue
        await this.syncNutritionLocksForDate(userId, existing.date)
        return { success: true, action, mealId }
      }

      const { plan, ...meal } = existing
      const now = new Date()
      const saved = await updateMealIfUnchanged(
        meal,
        action === 'replace'
          ? {
              // Only the food changes: the meal keeps the session, target and time it was saved for.
              mealJson: {
                ...this.normalizeMealPayload(payload!.meal),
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

    const mealsWithIngredients = (plan.meals || []).filter((meal: any) => {
      const status = String(meal.status || '').toUpperCase()
      if (['SKIPPED', 'REPLACED', 'DONE'].includes(status)) return false
      if (hours) {
        const at = new Date(meal.scheduledAt)
        // UTC midnight of its day stands for "time unknown".
        const hasTime = at.getTime() !== toDayStartUtc(meal.date).getTime()
        if (hasTime && (at < hours.from || at >= hours.to)) return false
      }
      return Array.isArray(meal.mealJson?.ingredients) && meal.mealJson.ingredients.length > 0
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

    for (const meal of eligibleMeals) {
      // Ingredients retain the full recipe at persistence time. Apply only this row's
      // saved share; excluded sibling rows must not redistribute their allocation.
      const allocationRatio = mealShare(meal.mealJson)
      for (const ingredient of meal.mealJson.ingredients as any[]) {
        const name = normalizeIngredientName(ingredient?.item || ingredient?.name)
        const unit = String(ingredient?.unit || '').trim()
        if (!name) continue

        const key = `${name.toLowerCase()}|${unit.toLowerCase()}`
        // Ingredients come from AI-generated mealJson, so a quantity of 'two' is possible.
        // `Number(x || 0)` guards null but not that, and a single NaN propagates through every
        // later `+=` for the ingredient - the whole aggregated row renders as NaN.
        const quantity = (parseQuantity(ingredient?.quantity) ?? 0) * allocationRatio
        const existing = grouped.get(key)

        if (!existing) {
          grouped.set(key, {
            ingredient: name,
            quantity,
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

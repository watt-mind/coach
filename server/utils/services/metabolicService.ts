import type { PlannedWorkout } from '@prisma/client'
import { loadMealMarker } from '../nutrition/excluded-meals'
import { createError } from 'h3'
import { enduranceRaceSport } from '../../../shared/race-plan'
import {
  dailyBaseWindowKey,
  mealBelongsToWindow,
  windowWorkoutIds
} from '../../../shared/window-keys'
import { prisma } from '../db'
import { insertUserNotification, pushUserNotification } from '../notifications'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../repositories/nutritionRepository'
import { workoutRepository } from '../repositories/workoutRepository'
import { plannedWorkoutRepository } from '../repositories/plannedWorkoutRepository'
import {
  FUELING_CATEGORIES,
  FUELING_OVERRIDE_MS,
  remediationService,
  resolveFuelingOverrideFromEvents,
  SEVERE_SYMPTOM,
  type FuelingOverride,
  type SevereSymptomEvent
} from './remediationService'
import {
  getUserTimezone,
  getUserLocalDate,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  getTimestampDateKey,
  buildZonedDateTimeFromUtcDate,
  formatDateUTC,
  formatUserTime
} from '../date'
import {
  simulateEnergyDay,
  classifyGlycogenPercentage,
  buildDayFuelingPlan,
  carryForwardGlycogen,
  isExercise,
  resolveWorkoutDurationMin,
  toWorkoutEvents,
  hasLoggedNutritionData,
  estimateDailyCarbTargetGrams,
  ABSORPTION_PROFILES,
  getAbsorbedInInterval,
  getProfileForItem,
  getDateKey,
  selectRelevantWorkouts
} from '../nutrition-domain'
import { FUELING_SPORT_SETTINGS_SELECT } from '../nutrition-domain/energy'
import {
  isMarkedDone,
  selectClosedDayWorkouts,
  unrecordedSessions
} from '../nutrition-domain/workout-selection'
import { RACE_CATEGORIES } from '../planned-sessions'
import { dietaryConstraintValues } from '../nutrition/dietary-constraints'
import { withFuelingPlanLock } from '../nutrition/fueling-plan-lock'
import { eatingDateKey, loggedAtOnDay } from '../nutrition/eating-day'
import { loadRaceSessions, markRaces } from '../nutrition/race-sessions'
import { creditedWindowOfItem, foodOfPlannedMeal, carbsTickedOff } from '../nutrition/logged-window'
import {
  CARB_LOADING_DAYS,
  carbsToLoadAhead,
  loadCarbs,
  loadCarbsForRace,
  raceLoadingTarget
} from '../nutrition-domain/carb-loading'
import { dailyFatTarget, dailyProteinTarget } from '../nutrition-domain/day-plan'
import type { DayCarryOver, FuelingProfile } from '../nutrition-domain/types'
import {
  DEFAULT_WORKOUT_INTENSITY,
  DEFAULT_WORKOUT_START_HOUR,
  getWorkoutDate
} from '../nutrition-domain/workout'
import {
  getCurrentHydrationDebtMl,
  HYDRATION_DEBT_NUDGE_THRESHOLD_ML,
  MEAL_LINKED_WATER_ML
} from '../nutrition/hydration'
import { getUserNutritionSettings } from '../nutrition/settings'
import {
  applyCanonicalNutritionTargets,
  needsCalculatedPlan,
  withLockedTargets
} from '../nutrition/canonical-targets'
import { canCountDifferently, withStatedAmounts } from '../nutrition/totals'
import { bodyMetricResolver } from './bodyMetricResolver'
// The two services use each other, only inside their functions
import { nutritionPlanService } from './nutritionPlanService'

/** How far back a changed workout closes days again. */
const RECLOSE_DAYS = 30
/** How many days may lie between a changed day that was never closed and the next closed one. */
const MAX_UNCLOSED_DAYS = 7
/** Glycogen in percent and fluid in ml. */
const SAME_ENDING = 0.01

/** How far the start of a day may lie from the end of the day before, in % and ml. */
const HANDOFF_TOLERANCE = { glycogen: 1, fluidMl: 50 }

type TankState = { glycogen: number | null | undefined; fluid: number | null | undefined }

/** Whether a day starts where the one before ended. An ending that was not stored fits any start. */
function isSameHandoff(start: TankState, ending: TankState) {
  const isWithin = (from: number | null | undefined, to: number | null | undefined, max: number) =>
    to == null || Math.abs((from ?? 0) - to) <= max
  // A surplus of fluid is not carried into the next day.
  const debt = (fluid: number | null | undefined) => fluid && Math.max(0, fluid)
  return (
    isWithin(start.glycogen, ending.glycogen, HANDOFF_TOLERANCE.glycogen) &&
    isWithin(debt(start.fluid), debt(ending.fluid), HANDOFF_TOLERANCE.fluidMl)
  )
}

/**
 * The glycogen in percent that the day after `day` starts with, by one rule for every reader. A
 * stored ending is what the simulation of the day gave, so it goes through this too.
 */
function glycogenAfter(
  day: { record: any; isOpen: boolean },
  ending: number | null | undefined,
  settings: any
): number {
  const metabolicFloor = settings?.metabolicFloor || 0.6
  if (ending == null || !Number.isFinite(ending)) return metabolicFloor * 100
  // The rest of an open day is planned, so nothing is missing from it
  return carryForwardGlycogen(
    ending,
    day.isOpen || hasLoggedNutritionData(day.record),
    metabolicFloor
  )
}

interface FuelingWindow {
  type: string
  startTime: string
  endTime: string
  workoutTitle?: string
  targetCarbs?: number
  targetProtein?: number
  targetFat?: number
  description?: string
  status?: string
  slotName?: string
}

async function resolveWeightKg(
  userId: string,
  user?: {
    weight?: number | null
    weightSourceMode?: string | null
    dashboardSettings?: any
  } | null
) {
  const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
    weight: user?.weight,
    weightSourceMode: user?.weightSourceMode,
    ...(user && 'dashboardSettings' in user ? { dashboardSettings: user.dashboardSettings } : {})
  })

  return effectiveWeight.value || 75
}

interface NutritionPlanSummary {
  windows?: FuelingWindow[]
  dailyTotals?: {
    carbs: number
    protein: number
    fat: number
    calories: number
  }
}

/**
 * Hard ceiling on the span `getWaveRange` will simulate, in days (inclusive of both ends).
 *
 * The wave simulation produces ~97 timeline points per day and issues per-day work, so the cost of
 * a call is linear in the span. Without a bound, a single request asking for years of wave burns
 * thousands of times the intended CPU/DB budget (CW-73).
 *
 * This is the *defensive* limit — the last line of defence for any caller, including ones that
 * forget to validate. HTTP handlers apply their own, stricter limits (see
 * `MAX_WAVE_RANGE_DAYS` in `server/api/nutrition/metabolic-wave.get.ts` and the `daysAhead`
 * clamp in `extended-wave.get.ts`); this one only exists so that no caller can ever get past it.
 */
export const MAX_WAVE_RANGE_SPAN_DAYS = 92

/** Lean workout select for metabolic simulation and fueling plan generation (excludes rawJson/aiAnalysisJson). */
const METABOLIC_WORKOUT_SELECT = {
  id: true,
  externalId: true,
  date: true,
  title: true,
  type: true,
  source: true,
  durationSec: true,
  intensity: true,
  tss: true,
  calories: true,
  kilojoules: true,
  manuallyEditedFields: true,
  avgTemp: true,
  plannedWorkoutId: true,
  plannedWorkout: {
    select: {
      fuelingStrategy: true,
      startTime: true,
      category: true
    }
  }
} as const

const METABOLIC_COMPLETED_WORKOUT_SELECT = {
  id: true,
  externalId: true,
  date: true,
  title: true,
  type: true,
  source: true,
  durationSec: true,
  intensity: true,
  tss: true,
  calories: true,
  kilojoules: true,
  manuallyEditedFields: true,
  avgTemp: true,
  plannedWorkoutId: true
} as const

/** Lean planned workout select for metabolic simulation and fueling plan generation (excludes rawJson and generation snapshots). */
const METABOLIC_PLANNED_SELECT = {
  id: true,
  userId: true,
  date: true,
  title: true,
  description: true,
  type: true,
  category: true,
  durationSec: true,
  distanceMeters: true,
  tss: true,
  workIntensity: true,
  completed: true,
  completionStatus: true,
  startTime: true,
  fuelingStrategy: true,
  structuredWorkout: true,
  trainingWeekId: true,
  completedWorkouts: { where: { isDuplicate: false }, select: { id: true } }
} as const

/** Lean nutrition select for metabolic simulation and fueling plan generation (excludes rawJson, aiAnalysis, aiAnalysisJson, explanations). */
const METABOLIC_NUTRITION_SELECT = {
  id: true,
  userId: true,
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
  caloriesGoal: true,
  proteinGoal: true,
  carbsGoal: true,
  fatGoal: true,
  fuelingPlan: true,
  isManualLock: true,
  sourcePrecedence: true,
  startingGlycogenPercentage: true,
  startingFluidDeficit: true,
  endingGlycogenPercentage: true,
  endingFluidDeficit: true,
  hydrationResetAt: true,
  isChainValid: true,
  updatedAt: true
} as const

const METABOLIC_STATE_MAX_DEPTH = 5

/** How many days before a day are searched for a session that still goes on. */
const MAX_WORKOUT_DAYS = 5

/** How often a day is calculated anew when something else writes it meanwhile. */
const MAX_FUELING_SAVES = 5

const METABOLIC_USER_SELECT = {
  weight: true,
  weightSourceMode: true,
  ftp: true,
  dashboardSettings: true,
  sportSettings: { select: FUELING_SPORT_SETTINGS_SELECT }
} as const

interface PreloadedMetabolicAthlete {
  settings: any
  timezone: string
  weightKg: number
  ftp: number
  sportSettings?: FuelingProfile['sportSettings']
}

interface PreloadedMetabolicWindow {
  /** The first day that was read. */
  start: Date
  athlete: PreloadedMetabolicAthlete
  todayLocal: Date
  now: Date
  nutritionByDate: Map<string, any>
  completedByDate: Map<string, any[]>
  plannedByDate: Map<string, any[]>
  severeEvents: SevereSymptomEvent[]
  loadCarbsAhead: CarbLoader
  readSavedMeals: SavedMealReader
}

/** Adds to a day's plan the carbohydrate that the big days after it cannot hold. */
type CarbLoader = <T extends { windows: any[]; dailyTotals: any }>(
  date: Date,
  plan: T
) => Promise<T>

/** The meals saved in the weekly plans for one day. */
type SavedMealReader = (date: Date) => Promise<any[]>

/** Reads the saved meals of all the days once, when the first of them is asked for. */
function createSavedMealReader(userId: string, from: Date, to: Date): SavedMealReader {
  let mealsByDate: Promise<Map<string, any[]>> | undefined
  const read = async () => {
    try {
      const meals = await prisma.nutritionPlanMeal.findMany({
        where: { plan: { userId }, date: { gte: from, lte: to } },
        select: {
          date: true,
          windowType: true,
          scheduledAt: true,
          status: true,
          targetJson: true,
          mealJson: true
        }
      })
      return groupByKey(meals as any[], (meal) => formatDateUTC(meal.date))
    } catch (err) {
      console.warn('[metabolicService] Could not read the saved meals:', err)
      return new Map<string, any[]>()
    }
  }
  return async (date) => (await (mealsByDate ??= read())).get(formatDateUTC(date)) ?? []
}

/** Whether a day locked by hand has windows of its own, which then stay as they are. */
function hasLockedPlan(nutrition: any) {
  return Boolean(nutrition?.isManualLock && nutrition.fuelingPlan?.windows?.length)
}

/** Whether a session is an endurance race for fueling. */
function isRace(type?: string | null, category?: string | null) {
  return RACE_CATEGORIES.includes(category ?? '') && enduranceRaceSport({ type }) !== null
}

function addDays(date: Date, days: number) {
  const result = new Date(date)
  result.setUTCDate(date.getUTCDate() + days)
  return result
}

function groupByKey<T>(rows: T[], keyOf: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

/** Reads once, and again only for a day before the ones already read. */
function readFromDay<T>(read: (from: Date) => Promise<T>) {
  let known: { from: Date; value: Promise<T> } | undefined
  return (from: Date) => {
    if (!known || from < known.from) known = { from, value: read(from) }
    return known.value
  }
}

/**
 * On a day that is over, sessions that were not done need no fuel once another one was recorded.
 * It may also be the same session, imported and not linked to its plan yet. A past day without any
 * recording keeps its plan: not every athlete records.
 */
function withoutMissedSessions(
  plannedByDate: Map<string, any[]>,
  completedByDate: Map<string, any[]>,
  today: Date
) {
  const todayKey = formatDateUTC(today)
  return new Map(
    [...plannedByDate].map(([key, planned]) => [
      key,
      key >= todayKey || !completedByDate.get(key)?.length ? planned : planned.filter(isMarkedDone)
    ])
  )
}

/**
 * Preloaded sessions come without their activities. One that was done on another day has its
 * activity there, which the comparison within a day does not see.
 */
function withoutLinkedSessions(planned: any[], workouts: any[]) {
  const linkedIds = new Set(workouts.map((w) => w.plannedWorkoutId).filter(Boolean))
  return planned.filter((p) => !linkedIds.has(p.id))
}

export interface PreloadedMetabolicRangeData {
  timezone?: string
  settings?: any
  user?: {
    weight?: number | null
    weightSourceMode?: string | null
    ftp?: number | null
    dashboardSettings?: any
    sportSettings?: FuelingProfile['sportSettings']
  } | null
  weightKg?: number
  nutrition?: any[]
  workouts?: any[]
  plannedWorkouts?: any[]
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Inclusive span of a date range in whole days (same day => 1).
 */
export function waveRangeSpanDays(startDate: Date, endDate: Date) {
  return Math.floor((endDate.getTime() - startDate.getTime()) / MS_PER_DAY) + 1
}

/** How long before midnight the windows of a next day without a stored plan are worked out. */
const LATE_IN_DAY_MS = 6 * 60 * 60 * 1000

export const metabolicService = {
  getDailyBaseWindowKey(slotName?: string) {
    // Canonical slugifier shared with the generator and the app; a drifted local copy here once
    // produced 'DAILY_BASE:lunch-' for 'Lunch!' and unlinked the stored meal.
    return dailyBaseWindowKey(slotName)
  },

  /**
   * Stable persistence key for a window. Several windows of the same type can exist on one day
   * (two sessions => two PRE windows), so the type alone is not an identity.
   */
  getWindowKey(window: any, timezone: string): string {
    if (window?.windowKey) return String(window.windowKey)

    if (window?.type === 'DAILY_BASE') {
      const slotName = (
        window.slotName ||
        window.label ||
        this.getMealSlotName(new Date(window.startTime), timezone)
      )
        ?.toString()
        ?.trim()
      return this.getDailyBaseWindowKey(slotName)
    }

    // Windows persisted before stable keys existed carry no ordinal; treat them as the first.
    return `${window?.type}#1`
  },

  matchPlanMealToWindow(planMeal: any, window: any, timezone: string, dayWindows: any[] = []) {
    return mealBelongsToWindow(planMeal, window, dayWindows, this.getWindowKey(window, timezone))
  },

  /**
   * The label to show for a window that may already carry one from a previous generation.
   *
   * A stored label used to win outright, so once a window had been labelled from the time of day it
   * kept that label forever - production plans exist with `slotName: "Snack"` and `label: "Lunch"`
   * on the same window, which renders as two "Lunch" headings on one day. The slot name is the
   * athlete's own word for the meal and is what the window key is built from, so whenever there is
   * one the label is recomputed from it.
   */
  resolveWindowDisplayLabel(window: any, timezone: string): string {
    if (window?.slotName) return this.buildWindowLabel(window, timezone)
    return window?.label || this.buildWindowLabel(window, timezone)
  },

  /**
   * Human-facing window label, e.g. "Pre-Workout Breakfast" or "Intra-Workout Fueling".
   */
  buildWindowLabel(window: any, timezone: string): string {
    const configuredSlotName =
      typeof window?.slotName === 'string' && window.slotName.trim() ? window.slotName.trim() : null
    const mealName =
      configuredSlotName || this.getMealSlotName(new Date(window.startTime), timezone)

    if (window?.type === 'PRE_WORKOUT') return `Pre-Workout ${mealName}`
    if (window?.type === 'POST_WORKOUT') return `Post-Workout ${mealName}`
    if (window?.type === 'INTRA_WORKOUT') return 'Intra-Workout Fueling'
    if (window?.type === 'TRANSITION') return `${mealName} (Lead-up)`
    return mealName
  },

  isActivePlanMeal(planMeal: any) {
    const status = String(planMeal?.status || 'PLANNED').toUpperCase()
    return status !== 'SKIPPED' && status !== 'REPLACED'
  },

  /**
   * Internal helper to get merged workouts for a date (completed + planned-but-not-yet-completed).
   */
  async getRelevantWorkouts(userId: string, date: Date, timezone: string) {
    const rangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(date))
    const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(date))

    const [completed, planned, races] = await Promise.all([
      workoutRepository.getForUser(userId, {
        startDate: rangeStart,
        endDate: rangeEnd,
        select: METABOLIC_WORKOUT_SELECT
      }),
      plannedWorkoutRepository.list(userId, {
        startDate: date,
        endDate: date,
        select: METABOLIC_PLANNED_SELECT
      }),
      loadRaceSessions(userId, date, date, timezone)
    ])

    return selectRelevantWorkouts(markRaces(completed, races), [
      ...markRaces(planned, races),
      ...races
    ])
  },

  /**
   * Internal helper to get only what happened on a date: logged workouts and sessions marked done -
   * no planned/ghost sessions. Used for days being treated as final, where a workout that was planned but never
   * actually completed must not be simulated as though it happened.
   */
  async getCompletedWorkoutsOnly(userId: string, date: Date, timezone: string) {
    const rangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(date))
    const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(date))

    const [completed, planned] = await Promise.all([
      workoutRepository.getForUser(userId, {
        startDate: rangeStart,
        endDate: rangeEnd,
        includeDuplicates: false,
        select: METABOLIC_COMPLETED_WORKOUT_SELECT
      }),
      plannedWorkoutRepository.list(userId, {
        startDate: date,
        endDate: date,
        select: METABOLIC_PLANNED_SELECT
      })
    ])

    return selectClosedDayWorkouts(completed, planned ?? [])
  },

  /**
   * Canonical single-day metabolic simulation core, shared by `finalizeDay` and `getDailyTimeline`
   * (CW-76).
   *
   * These two used to duplicate this math with different inputs - `finalizeDay` used completed
   * workouts and real logged nutrition only, while `getDailyTimeline` unconditionally merged in
   * planned-but-not-yet-completed workouts and, when nothing was logged, synthetic meal
   * projections. Their `endingGlycogenPercentage` values could drift apart by more than the 1%
   * tolerance the day-to-day handoff (`getMetabolicStateForDate` / `repairMetabolicChain`) depends
   * on, bypassing the fast path and forcing a full re-simulation on every read.
   *
   * Policy for what a day's simulation should include:
   *  - `includePlannedWorkouts: false` / `projectPlan: false` - "finalized" mode.
   *    A day that has already ended is closed out on what actually happened: completed workouts and
   *    real logged nutrition. A planned-but-never-completed workout is a ghost session that didn't
   *    happen and must not drain the tank, and no plan is made up for a day that had none.
   *  - `includePlannedWorkouts: true` / `projectPlan: true` - "projected" mode. Today or a future
   *    day has no "what actually happened" yet for hours that have not occurred, so planned
   *    workouts and the day's fueling plan stand in for real data that doesn't exist yet. The plan
   *    is the stored one, or the one the day would get, and it is the only source of meals nobody
   *    has logged.
   *
   * `finalizeDay` always simulates in finalized mode - it exists specifically to close a day out.
   * `getDailyTimeline` picks the mode per call based on whether the requested date is already in
   * the past, so simulating a past day here agrees with what `finalizeDay` persisted for it, while
   * today/future behavior (planned workouts + projected plan) is unchanged.
   *
   * Every day also gets what the day before left unfinished at midnight.
   */
  async simulateDayCore(
    userId: string,
    date: Date,
    startingGlycogen: number,
    startingFluid: number,
    policy: {
      includePlannedWorkouts: boolean
      projectPlan: boolean
      expectOpenMeals?: boolean
    },
    currentTime: Date = new Date(),
    ghostMeal?: any
  ): Promise<{
    points: any[]
    explain: ReturnType<typeof simulateEnergyDay>['explain']
    dayNutrition: any
    record: any
    dayWorkouts: any[]
    timezone: string
    settings: any
    weightKg: number
  }> {
    const [timezone, settings, user] = await Promise.all([
      getUserTimezone(userId),
      getUserNutritionSettings(userId),
      prisma.user.findUnique({
        where: { id: userId },
        select: METABOLIC_USER_SELECT
      })
    ])

    const weightKg = await resolveWeightKg(userId, user)

    const athlete = {
      settings,
      timezone,
      weightKg,
      ftp: user?.ftp || 0,
      sportSettings: user?.sportSettings
    }

    const [day, carryOver] = await Promise.all([
      this.loadSimulationDay(userId, date, athlete, policy, currentTime),
      this.getCarryOverInto(userId, date, athlete, currentTime)
    ])

    const { points, explain } = simulateEnergyDay(
      day.record,
      day.dayWorkouts,
      { ...settings, weight: weightKg }, // Inject converted weight
      timezone,
      ghostMeal,
      {
        startingGlycogenPercentage: startingGlycogen,
        startingFluidDeficit: startingFluid,
        carryOver,
        now: currentTime,
        expectOpenMeals: policy.expectOpenMeals
      }
    )

    return { points, explain, ...day, timezone, settings, weightKg }
  },

  /** Reads one day and builds the record it is simulated from. */
  async loadSimulationDay(
    userId: string,
    date: Date,
    athlete: { settings: any; timezone: string; weightKg: number; ftp: number },
    policy: { includePlannedWorkouts: boolean; projectPlan: boolean },
    now: Date
  ) {
    const [dayWorkouts, dayNutrition] = await Promise.all([
      policy.includePlannedWorkouts
        ? this.getRelevantWorkouts(userId, date, athlete.timezone)
        : this.getCompletedWorkoutsOnly(userId, date, athlete.timezone),
      nutritionRepository.getByDate(userId, date)
    ])
    const record = await this.buildSimulationRecord(
      userId,
      date,
      dayNutrition,
      dayWorkouts,
      athlete,
      policy.projectPlan,
      now
    )

    return { dayWorkouts, dayNutrition, record }
  },

  /**
   * The nutrition record a day is simulated from. Where the plan has to stand in for meals to come
   * and none is stored, the record gets the plan the day would get, so that the simulation reads
   * its meals from one place.
   */
  async buildSimulationRecord(
    userId: string,
    date: Date,
    dayNutrition: any,
    dayWorkouts: any[],
    athlete: {
      settings: any
      timezone: string
      weightKg: number
      ftp: number
      sportSettings?: FuelingProfile['sportSettings']
    },
    projectPlan: boolean,
    now: Date,
    preloadedSevereEvents?: readonly SevereSymptomEvent[],
    loadCarbsAhead?: CarbLoader,
    readSavedMeals: SavedMealReader = createSavedMealReader(userId, date, date)
  ) {
    const { settings, timezone, weightKg, ftp } = athlete
    dayNutrition = await this.withFoodAsStated(dayNutrition)
    const withMeals = async (plan: any) =>
      plan?.windows?.length
        ? {
            ...plan,
            windows: this.eatSavedMeals(plan.windows, await readSavedMeals(date), timezone)
          }
        : plan
    const isLoggedOrPlanned = dayNutrition && (!projectPlan || dayNutrition.fuelingPlan?.windows)
    if (isLoggedOrPlanned) {
      return { ...dayNutrition, date, fuelingPlan: await withMeals(dayNutrition.fuelingPlan) }
    }

    const profile = this.buildFuelingProfile(settings, weightKg, ftp, athlete.sportSettings)
    // Only planned rows have a `completed` field
    const contexts = this.resolveDayWorkoutContexts(
      dayWorkouts.filter((w) => w.completed === undefined),
      dayWorkouts.filter((w) => w.completed !== undefined),
      timezone
    )

    if (!projectPlan) {
      // A day without a saved plan still has a real target. Defaulting to the lowest fuel state's
      // minimum would understate it.
      return {
        date,
        carbsGoal: estimateDailyCarbTargetGrams(profile, contexts, { date }),
        proteinGoal: dailyProteinTarget(profile),
        fatGoal: dailyFatTarget(profile)
      }
    }

    const dayPlan = this.buildFuelingPlanFromContexts(
      profile,
      contexts,
      date,
      this.resolveDayMealSlots(settings, date, timezone),
      await this.getDayFuelingOverride(userId, date, timezone, now, preloadedSevereEvents),
      timezone,
      dayNutrition
    )
    const plan = dayNutrition?.isManualLock
      ? dayPlan
      : await (loadCarbsAhead ?? this.createCarbLoader(userId, athlete, date, now))(date, dayPlan)
    return {
      ...dayNutrition,
      date,
      fuelingPlan: await withMeals(plan),
      carbsGoal: dayNutrition?.carbsGoal ?? plan.dailyTotals.carbs
    }
  },

  /**
   * A day with the amounts of its food that its totals count. The notes about them are part of
   * `rawJson`, which is large, so it is only read for a day where they can change something.
   */
  async withFoodAsStated(dayNutrition: any): Promise<any> {
    if (!dayNutrition || !canCountDifferently(dayNutrition)) return dayNutrition
    const { rawJson } =
      dayNutrition.rawJson !== undefined || !dayNutrition.id
        ? dayNutrition
        : ((await prisma.nutrition.findUnique({
            where: { id: dayNutrition.id },
            select: { rawJson: true }
          })) ?? {})
    return withStatedAmounts({ ...dayNutrition, rawJson })
  },

  /**
   * The windows of a day with what the athlete chose to eat in place of the targets: the portion of
   * a saved meal, and nothing for a meal that is skipped.
   */
  eatSavedMeals(windows: any[], meals: any[], timezone: string) {
    if (meals.length === 0) return windows
    return windows.map((window) => {
      const ofWindow = meals.filter((meal) =>
        this.matchPlanMealToWindow(meal, window, timezone, windows)
      )
      const { totals, absorptionType } =
        ofWindow.find((meal) => this.isActivePlanMeal(meal))?.mealJson ?? {}
      if (totals) {
        return {
          ...window,
          targetCarbs: Number(totals.carbs) || 0,
          targetProtein: Number(totals.protein) || 0,
          targetFat: Number(totals.fat) || 0,
          absorptionType
        }
      }
      return ofWindow.some((meal) => meal.status === 'SKIPPED')
        ? { ...window, targetCarbs: 0, targetProtein: 0, targetFat: 0, targetFluid: 0 }
        : window
    })
  },

  /**
   * The one place that moves carbohydrate from a big day to the days before it, so that every view
   * of a day gives the same targets. The workouts after `lastDate` are read once, when the first
   * plan needs them, unless they are given.
   */
  createCarbLoader(
    userId: string,
    athlete: PreloadedMetabolicAthlete,
    lastDate: Date,
    now: Date,
    known?: {
      completedByDate: Map<string, any[]>
      plannedByDate: Map<string, any[]>
      severeEvents?: readonly SevereSymptomEvent[]
    },
    /** Day plans already built, before anything is moved */
    plans: Map<string, any> = new Map()
  ): CarbLoader {
    const { settings, timezone, weightKg, ftp } = athlete
    const profile = this.buildFuelingProfile(settings, weightKg, ftp, athlete.sportSettings)
    const to = addDays(lastDate, CARB_LOADING_DAYS)

    const readWorkouts = readFromDay(async (from) => {
      const [completed, planned, races] = await Promise.all([
        workoutRepository.getForUser(userId, {
          startDate: getStartOfLocalDateUTC(timezone, formatDateUTC(from)),
          endDate: getEndOfLocalDateUTC(timezone, formatDateUTC(to)),
          includeDuplicates: false,
          select: METABOLIC_WORKOUT_SELECT
        }),
        plannedWorkoutRepository.list(userId, {
          startDate: from,
          endDate: to,
          select: METABOLIC_PLANNED_SELECT
        }),
        loadRaceSessions(userId, from, to, timezone)
      ])
      const completedByDate = groupByKey(markRaces((completed ?? []) as any[], races), (w) =>
        getTimestampDateKey(w.date, timezone)
      )
      return {
        completedByDate,
        plannedByDate: withoutMissedSessions(
          groupByKey([...markRaces((planned ?? []) as any[], races), ...races], (w) =>
            formatDateUTC(new Date(w.date))
          ),
          completedByDate,
          getUserLocalDate(timezone, now)
        )
      }
    })

    const readLockedDays = readFromDay(async (from) => {
      const rows = await nutritionRepository.getForUser(userId, {
        startDate: from,
        endDate: to,
        select: { date: true, isManualLock: true }
      })
      return new Set(
        (rows ?? []).filter((row) => row.isManualLock).map((row) => formatDateUTC(row.date))
      )
    })

    const planDay = async (date: Date, contexts: any[]) =>
      this.buildFuelingPlanFromContexts(
        profile,
        contexts,
        date,
        this.resolveDayMealSlots(settings, date, timezone),
        await this.getDayFuelingOverride(userId, date, timezone, now, known?.severeEvents),
        timezone
      )

    return async (date, plan) => {
      const { completedByDate, plannedByDate } = known ?? (await readWorkouts(addDays(date, 1)))

      const laterDays = Array.from({ length: CARB_LOADING_DAYS }, (_, index) => {
        const day = addDays(date, index + 1)
        const key = formatDateUTC(day)
        const contexts = this.resolveDayWorkoutContexts(
          completedByDate.get(key) || [],
          plannedByDate.get(key) || [],
          timezone
        )
        return { day, key, contexts }
      })
      // Only a day with training has carbohydrate to move. The rest days before it can take some.
      const lastBigDay = laterDays.findLastIndex(({ contexts }) => contexts.length > 0)
      if (lastBigDay < 0) return plan

      const raceTarget = plan.dailyTotals.isRescueProtocol
        ? 0
        : raceLoadingTarget(
            laterDays.map(({ contexts }) => contexts),
            weightKg,
            settings.fuelState3Max ?? undefined
          )

      const laterPlans = await Promise.all(
        laterDays.slice(0, lastBigDay + 1).map(({ day, key, contexts }) => {
          if (!plans.has(key)) plans.set(key, planDay(day, contexts))
          return plans.get(key)
        })
      )
      if (laterPlans.every((later) => !later.dailyTotals.unplacedCarbs)) {
        return loadCarbsForRace(plan, raceTarget, weightKg, now)
      }

      // A day locked by hand neither gives carbohydrate away nor takes any
      const lockedDays = await readLockedDays(addDays(date, 1))
      const openPlans = laterPlans.map((laterPlan, index) =>
        lockedDays.has(laterDays[index]!.key) ? null : laterPlan
      )
      const loaded = loadCarbs(plan, carbsToLoadAhead(openPlans, weightKg), weightKg, now)
      return loadCarbsForRace(loaded, raceTarget, weightKg, now)
    }
  },

  /**
   * Calculates the full energy timeline for a specific day.
   * Centralizes logic for workout merging, meal synthesis policy, and timeline generation.
   * Returns both the points (for charts) and the liveStatus (for the tank).
   */
  async getDailyTimeline(
    userId: string,
    date: Date,
    startingGlycogen: number,
    startingFluid: number,
    currentTime: Date = new Date(),
    preloadedWindow?: PreloadedMetabolicWindow | null,
    /** The moment the tank is read at, when it is not the clock of the simulation. */
    observedAt: Date = currentTime
  ) {
    const dayBefore = new Date(date)
    dayBefore.setUTCDate(date.getUTCDate() - 1)
    const canUsePreloaded = Boolean(preloadedWindow && dayBefore >= preloadedWindow.start)

    const timezone = canUsePreloaded
      ? preloadedWindow!.athlete.timezone
      : await getUserTimezone(userId)
    const todayLocal = canUsePreloaded ? preloadedWindow!.todayLocal : getUserLocalDate(timezone)
    // CW-76: a day that has already ended agrees with `finalizeDay` - completed workouts and real
    // logged nutrition only. Today/future behavior (planned workouts + projected plan) is
    // unchanged.
    const isPast = date < todayLocal

    let points: any[]
    let explain: ReturnType<typeof simulateEnergyDay>['explain']
    let dayNutrition: any
    let dayWorkouts: any[]
    let settings: any

    if (canUsePreloaded) {
      const preloaded = preloadedWindow!
      const {
        athlete,
        nutritionByDate,
        completedByDate,
        plannedByDate,
        severeEvents,
        loadCarbsAhead,
        readSavedMeals
      } = preloaded
      const loadDay = async (dayDate: Date, isOpenDay: boolean) => {
        const dateKey = formatDateUTC(dayDate)
        const completed = completedByDate.get(dateKey) || []
        const planned = plannedByDate.get(dateKey) || []
        const workouts = (isOpenDay ? selectRelevantWorkouts : selectClosedDayWorkouts)(
          completed,
          planned
        )
        const nutrition = nutritionByDate.get(dateKey) ?? null
        const simRecord = await this.buildSimulationRecord(
          userId,
          dayDate,
          nutrition,
          workouts,
          athlete,
          isOpenDay,
          currentTime,
          severeEvents,
          loadCarbsAhead,
          readSavedMeals
        )
        return { dayWorkouts: workouts, dayNutrition: nutrition, record: simRecord }
      }

      const [day, carryOver] = await Promise.all([
        loadDay(date, !isPast),
        this.getCarryOverInto(userId, date, athlete, currentTime, preloaded)
      ])

      const sim = simulateEnergyDay(
        day.record,
        day.dayWorkouts,
        { ...athlete.settings, weight: athlete.weightKg },
        athlete.timezone,
        undefined,
        {
          startingGlycogenPercentage: startingGlycogen,
          startingFluidDeficit: startingFluid,
          carryOver,
          now: currentTime
        }
      )
      points = sim.points
      explain = sim.explain
      dayNutrition = day.dayNutrition
      dayWorkouts = day.dayWorkouts
      settings = athlete.settings
    } else {
      const core = await this.simulateDayCore(
        userId,
        date,
        startingGlycogen,
        startingFluid,
        { includePlannedWorkouts: !isPast, projectPlan: !isPast },
        currentTime
      )
      points = core.points
      explain = core.explain
      dayNutrition = core.dayNutrition
      dayWorkouts = core.dayWorkouts
      settings = core.settings
    }

    const rangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(date))
    const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(date))

    const journeyEvents = await prisma.athleteJourneyEvent.findMany({
      where: {
        userId,
        timestamp: {
          gte: rangeStart,
          lte: rangeEnd
        }
      },
      orderBy: { timestamp: 'asc' }
    })

    // DERIVE LIVE STATUS FROM POINTS (SINGLE SOURCE OF TRUTH)
    const nowTs = observedAt.getTime()
    // Read at the end of the day, it is the midnight point that counts, not the one before
    const nowIdx = nowTs >= rangeEnd.getTime() ? -1 : points.findIndex((p) => p.timestamp > nowTs)
    // Before the first point, the day has not begun
    const activePoint = nowIdx < 0 ? points[points.length - 1] : points[Math.max(0, nowIdx - 1)]

    const percentage =
      activePoint?.level ?? (settings?.metabolicFloor ? settings.metabolicFloor * 100 : 60)

    // Explains the level of this very point
    const breakdown = explain(points.indexOf(activePoint))
    const { state, advice } = classifyGlycogenPercentage(percentage)

    return {
      points,
      dayNutrition,
      dayWorkouts,
      journeyEvents,
      liveStatus: { percentage, state, advice, breakdown }
    }
  },

  /** The windows a day would get. A failure only costs what is shown of them the evening before. */
  async getUnsavedWindows(userId: string, date: Date): Promise<any[]> {
    try {
      const { plan } = await this.calculateFuelingPlanForDate(userId, date, { persist: false })
      return (plan as any)?.windows ?? []
    } catch (error) {
      console.warn('[metabolicService] could not compute the windows of the next day', error)
      return []
    }
  },

  /**
   * Canonical meal-target context for recommendation systems.
   * Derives "what to eat now" from the same metabolic timeline and fueling windows.
   */
  async getMealTargetContext(userId: string, date: Date, now: Date = new Date()) {
    const preloadedWindow = await this.preloadMetabolicStateWindow(userId, date, undefined, now)
    const timezone = preloadedWindow?.athlete.timezone ?? (await getUserTimezone(userId))
    const state = await this.getMetabolicStateForDate(userId, date, 0, preloadedWindow)
    const { points, dayNutrition, liveStatus } = await this.getDailyTimeline(
      userId,
      date,
      state.startingGlycogen,
      state.startingFluid,
      now,
      preloadedWindow
    )

    const currentPoint =
      [...points].reverse().find((p) => p.timestamp <= now.getTime()) || points[0]

    const plan = await prisma.nutritionPlan.findFirst({
      where: {
        userId,
        startDate: { lte: date },
        endDate: { gte: date }
      },
      include: { meals: true }
    })

    const planMeals: any[] = plan?.meals ?? []
    let markMeal = planMeals.length ? await loadMealMarker(userId) : undefined

    const summary = plan?.summaryJson as unknown as NutritionPlanSummary
    const windows = Array.isArray(summary?.windows)
      ? [...(summary.windows as FuelingWindow[])]
          .map((w) => ({
            ...w,
            start: new Date(w.startTime),
            end: new Date(w.endTime)
          }))
          .filter((w) => !isNaN(w.start.getTime()) && !isNaN(w.end.getTime()))
          .sort((a, b) => a.start.getTime() - b.start.getTime())
      : []

    // The targets of a day without a plan of its own are calculated, as for the nutrition page
    const isTargetCalculated = !dayNutrition || needsCalculatedPlan(dayNutrition)
    const computedPlan =
      windows.length === 0 || isTargetCalculated
        ? ((await this.calculateFuelingPlanForDate(userId, date, { persist: false }))
            .plan as unknown as NutritionPlanSummary)
        : undefined

    // Usually there are windows already
    if (windows.length === 0) {
      if (computedPlan?.windows) {
        windows.push(
          ...computedPlan.windows.map((w) => ({
            ...w,
            start: new Date(w.startTime),
            end: new Date(w.endTime)
          }))
        )
      }
    }

    const meals = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
    const CARRYOVER_LOOKBACK_MIN = 120
    const WINDOW_CARRYOVER_CAP_RATIO: Record<string, number> = {
      PRE_WORKOUT: 0.6,
      INTRA_WORKOUT: 0.3,
      POST_WORKOUT: 0.4,
      TRANSITION: 0.5
    }
    const CARRYOVER_TYPES = new Set(['PRE_WORKOUT', 'INTRA_WORKOUT', 'POST_WORKOUT', 'TRANSITION'])

    const resolveAbsorptionProfile = (item: any) => {
      const absorptionType = String(item?.absorptionType || '').toUpperCase()
      if (absorptionType && absorptionType in ABSORPTION_PROFILES) {
        return ABSORPTION_PROFILES[absorptionType as keyof typeof ABSORPTION_PROFILES]
      }
      return getProfileForItem(item?.name || item?.product_name || item?.title)
    }

    const estimateAbsorbedFraction = (carbs: number, minsSinceIntake: number, profile: any) => {
      if (carbs <= 0 || minsSinceIntake <= 0) return 0
      let absorbed = 0
      const step = 5
      for (let t = 0; t < minsSinceIntake; t += step) {
        absorbed += getAbsorbedInInterval(t, Math.min(t + step, minsSinceIntake), carbs, profile)
      }
      return Math.max(0, Math.min(1, absorbed / carbs))
    }

    // The food of a session around midnight is partly logged on the day before or after, and its
    // window can take food of this day that is planned with another one.
    const dayBefore = new Date(date)
    dayBefore.setUTCDate(date.getUTCDate() - 1)
    const dayAfter = new Date(date)
    dayAfter.setUTCDate(date.getUTCDate() + 1)
    const dateKey = formatDateUTC(date)
    const isToday = getTimestampDateKey(now, timezone) === dateKey
    const nearbyDays = await Promise.all(
      [dayBefore, dayAfter].map(async (day) => {
        const nutrition = (await nutritionRepository.getByDate(userId, day)) as any
        let stored = nutrition?.fuelingPlan?.windows
        // Days ahead often have no stored plan. Late in the day the first meal of tomorrow counts.
        if (day === dayAfter && !stored?.length && isToday) {
          const msLeft = getEndOfLocalDateUTC(timezone, dateKey).getTime() - now.getTime()
          if (msLeft < LATE_IN_DAY_MS || !windows.some((w) => w.end >= now)) {
            stored = await this.getUnsavedWindows(userId, day)
          }
        }
        const dayWindows: any[] = (Array.isArray(stored) ? stored : []).map((w: any) => ({
          ...w,
          start: new Date(w.startTime),
          end: new Date(w.endTime)
        }))
        return { date: day, nutrition, windows: dayWindows }
      })
    )
    const nearbyWindows = [...windows, ...nearbyDays.flatMap((day) => day.windows)]

    // A meal for a ride soon after midnight is eaten today, and one after a late ride can go on
    // from yesterday.
    const reachesToday = (w: any, day: Date) =>
      w.type !== 'DAILY_BASE' &&
      w.end >= now &&
      (day === dayBefore
        ? w.start <= now
        : eatingDateKey(w.type, w.start, formatDateUTC(day), timezone, windowWorkoutIds(w)) ===
          dateKey)
    const reachingDays = isToday
      ? nearbyDays
          .map((day) => ({
            ...day,
            reaching: day.windows.filter((w) => reachesToday(w, day.date))
          }))
          .filter(({ reaching }) => reaching.length > 0)
      : []
    const shownWindows = [...windows, ...reachingDays.flatMap(({ reaching }) => reaching)]

    const readItems = async (stored: any, day: Date) => {
      const nutrition = await this.withFoodAsStated(stored)
      return meals.flatMap((meal) => {
        const mealItems = Array.isArray(nutrition?.[meal]) ? nutrition[meal] : []
        return mealItems.map((item: any) => {
          const at = loggedAtOnDay(item, timezone, day)
          const logged = { ...item, mealType: meal, at }
          return {
            ...logged,
            creditedWindow: at && creditedWindowOfItem(windows, logged, nearbyWindows)
          }
        })
      })
    }
    const itemsNearby = await Promise.all(
      nearbyDays.map(({ nutrition, date: day }) => readItems(nutrition, day))
    )
    const loggedItems = [
      ...(await readItems(dayNutrition, date)),
      // Of another day only what was eaten around a session of this one
      ...itemsNearby
        .flat()
        .filter(
          ({ creditedWindow }) =>
            creditedWindow &&
            creditedWindow.type !== 'DAILY_BASE' &&
            shownWindows.includes(creditedWindow)
        )
    ]

    const dayActualCarbs = Math.max(0, Number((dayNutrition as any)?.carbs || 0))
    const inferredTargetFromWindows = windows.reduce(
      (sum, w: any) => sum + Math.max(0, Number(w.targetCarbs || 0)),
      0
    )
    const dayTargetCarbs = Math.max(
      0,
      Number(
        (isTargetCalculated ? computedPlan?.dailyTotals?.carbs : null) ??
          (dayNutrition && applyCanonicalNutritionTargets(dayNutrition as any).carbsGoal) ??
          summary?.dailyTotals?.carbs ??
          inferredTargetFromWindows
      )
    )
    // Meals that were only ticked off were eaten too.
    const tickedOffCarbs = carbsTickedOff(
      planMeals.filter((pm) => formatDateUTC(pm.date) === dateKey),
      (pm) => windows.find((w) => this.matchPlanMealToWindow(pm, w, timezone, windows)),
      loggedItems,
      windows,
      nearbyWindows
    )
    const dayRemainingCarbs = Math.max(0, dayTargetCarbs - dayActualCarbs - tickedOffCarbs)

    const progressOf = (
      w: any,
      day: { date: Date; windows: any[]; meals: any[]; remainingCarbs: number }
    ) => {
      const actualCarbs = loggedItems
        .filter((i: any) => i.creditedWindow === w)
        .reduce((sum: number, i: any) => sum + (i.carbs || 0), 0)

      const savedMeals = day.meals.filter(
        (pm) =>
          this.matchPlanMealToWindow(pm, w, timezone, day.windows) &&
          pm.date.toISOString().split('T')[0] === day.date.toISOString().split('T')[0]
      )
      const lockedMeal = savedMeals.find((pm) => this.isActivePlanMeal(pm))
      const skippedMeal = lockedMeal ? undefined : savedMeals.find((pm) => pm.status === 'SKIPPED')

      const targetCarbs = w.targetCarbs || 0
      // A meal that was eaten is no longer planned. Its carbohydrate counts through the logged food,
      // or, when it was only ticked off, through the meal itself.
      const mealJson = lockedMeal?.mealJson as any
      const isEaten = lockedMeal?.status === 'DONE'
      const mealCarbs = lockedMeal ? mealJson.totals.carbs : 0
      // Of a meal that was eaten in part, the rest is still planned. A ticked off meal may have
      // been logged too.
      const foodOf = (meal: any) =>
        foodOfPlannedMeal(meal, w, loggedItems, day.windows, nearbyWindows)
      const eatenCarbs = foodOf(lockedMeal).reduce(
        (sum: number, i: any) => sum + (Number(i.carbs) || 0),
        0
      )
      const plannedCarbs = isEaten ? 0 : Math.max(0, mealCarbs - eatenCarbs)
      // Also of meals that were ticked off before another one took their place.
      const tickedOffCarbs = carbsTickedOff(
        savedMeals,
        () => w,
        loggedItems,
        day.windows,
        nearbyWindows
      )
      // What a meal chosen now has to cover: the saved one does not count, as it would be replaced.
      const rawOpenCarbs = Math.max(0, targetCarbs - actualCarbs - tickedOffCarbs)
      const rawUnmetCarbs = Math.max(0, rawOpenCarbs - plannedCarbs)
      let carryoverCredit = 0

      if (rawOpenCarbs > 0 && CARRYOVER_TYPES.has(w.type)) {
        const windowStartMs = w.start.getTime()
        const lookbackStartMs = windowStartMs - CARRYOVER_LOOKBACK_MIN * 60 * 1000
        const capRatio = WINDOW_CARRYOVER_CAP_RATIO[w.type] ?? 0.4
        const maxCreditForWindow = Math.max(0, targetCarbs * capRatio)

        const weightedRecentCarbs = loggedItems
          .filter((i: any) => i.at && !i.creditedWindow)
          .map((i: any) => {
            const carbs = Math.max(0, Number(i.carbs || 0))
            const atMs = (i.at as Date).getTime()
            if (carbs <= 0 || atMs >= windowStartMs || atMs < lookbackStartMs) {
              return 0
            }

            const minsBeforeWindow = (windowStartMs - atMs) / 60000
            const recencyWeight = Math.max(
              0,
              Math.min(1, (CARRYOVER_LOOKBACK_MIN - minsBeforeWindow) / CARRYOVER_LOOKBACK_MIN)
            )
            const profile = resolveAbsorptionProfile(i)
            const absorbedFraction = estimateAbsorbedFraction(carbs, minsBeforeWindow, profile)
            const readinessWeight = 0.4 + absorbedFraction * 0.6

            return carbs * recencyWeight * readinessWeight
          })
          .reduce((sum: number, value: number) => sum + value, 0)

        carryoverCredit = Math.max(
          0,
          Math.min(rawOpenCarbs, maxCreditForWindow, weightedRecentCarbs)
        )
      }

      const openCarbs = Math.max(0, rawOpenCarbs - carryoverCredit)
      carryoverCredit = Math.min(rawUnmetCarbs, carryoverCredit)
      const effectiveUnmetCarbs = Math.max(0, rawUnmetCarbs - carryoverCredit)
      const requiredCarbs = Math.max(0, Math.min(effectiveUnmetCarbs, day.remainingCarbs))
      const timingOnly = day.remainingCarbs <= 0 && effectiveUnmetCarbs > 0

      return {
        type: w.type,
        windowKey: this.getWindowKey(w, timezone),
        label: this.resolveWindowDisplayLabel(w, timezone),
        slotName: (w as any).slotName,
        fuelingStrategy: (w as any).fuelingStrategy,
        startTime: w.start.toISOString(),
        endTime: w.end.toISOString(),
        workoutTitle: w.workoutTitle,
        plannedWorkoutIds: windowWorkoutIds(w),
        targetCarbs,
        targetProtein: w.targetProtein || 0,
        targetFat: w.targetFat || 0,
        targetKcal: w.targetKcal || 0,
        actualCarbs,
        plannedCarbs,
        planMealId: (lockedMeal ?? skippedMeal)?.id || null,
        planMealStatus: (lockedMeal ?? skippedMeal)?.status || null,
        lockedMeal:
          isEaten || !lockedMeal?.mealJson
            ? null
            : markMeal
              ? markMeal(lockedMeal.mealJson)
              : lockedMeal.mealJson,
        unmetCarbs: rawUnmetCarbs,
        carryoverCredit: Math.round(carryoverCredit),
        requiredCarbs: Math.round(requiredCarbs),
        openCarbs: Math.round(openCarbs),
        timingOnly
      }
    }

    const windowProgress = windows.map((w: any) =>
      progressOf(w, { date, windows, meals: planMeals, remainingCarbs: dayRemainingCarbs })
    )

    const reachingProgress = (
      await Promise.all(
        reachingDays.map(async (day) => {
          const dayPlan = await prisma.nutritionPlan.findFirst({
            where: { userId, startDate: { lte: day.date }, endDate: { gte: day.date } },
            include: { meals: true }
          })
          const meals: any[] = dayPlan?.meals ?? []
          if (meals.length > 0) markMeal ??= await loadMealMarker(userId)
          const goal = day.nutrition?.carbsGoal
          const tickedOff = carbsTickedOff(
            meals.filter((pm) => formatDateUTC(pm.date) === formatDateUTC(day.date)),
            (pm) =>
              day.windows.find((w) => this.matchPlanMealToWindow(pm, w, timezone, day.windows)),
            loggedItems,
            day.windows,
            nearbyWindows
          )
          const remainingCarbs =
            goal == null
              ? Infinity
              : Math.max(0, goal - Number(day.nutrition.carbs || 0) - tickedOff)
          return day.reaching.map((w) => ({
            ...progressOf(w, { ...day, meals, remainingCarbs }),
            // The day it is planned with, as in the weekly plan
            planDate: formatDateUTC(day.date)
          }))
        })
      )
    ).flat()

    // A meal that the athlete skipped is not offered again.
    const isAhead = (w: any) => new Date(w.endTime) >= now && w.planMealStatus !== 'SKIPPED'
    const activeOrNext = [windowProgress.find(isAhead), ...reachingProgress.filter(isAhead)]
      .filter((w): w is NonNullable<typeof w> & { planDate?: string } => Boolean(w))
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())[0]

    let suggestedIntakeNow: any = null
    if (activeOrNext && activeOrNext.requiredCarbs > 0) {
      const minutesToStart = Math.round(
        (new Date(activeOrNext.startTime).getTime() - now.getTime()) / 60000
      )
      const inWindow =
        minutesToStart <= 0 && new Date(activeOrNext.endTime).getTime() > now.getTime()

      let absorptionType: 'RAPID' | 'FAST' | 'BALANCED' | 'DENSE' | 'HYPER_LOAD' = 'DENSE'
      if (inWindow || minutesToStart <= 30) absorptionType = 'RAPID'
      else if (minutesToStart <= 60) absorptionType = 'FAST'
      else if (minutesToStart <= 120) absorptionType = 'BALANCED'

      const carbCap = inWindow ? 30 : minutesToStart <= 60 ? 45 : minutesToStart <= 120 ? 60 : 80
      const carbs = Math.max(0, Math.round(Math.min(activeOrNext.requiredCarbs, carbCap)))

      suggestedIntakeNow = {
        carbs,
        absorptionType,
        timing: inWindow ? 'Now (in fueling window)' : `In ~${Math.max(0, minutesToStart)} min`,
        basedOnWindowType: activeOrNext.type,
        // Identity of the window this suggestion is for, so locking a meal from the live feed
        // targets it rather than the first window that happens to share its type.
        basedOnWindowKey: activeOrNext.windowKey
      }
    }

    return {
      timezone,
      dateKey,
      currentTank: {
        percentage: liveStatus.percentage,
        state: liveStatus.state,
        advice: liveStatus.advice,
        pointLevel: currentPoint?.level ?? liveStatus.percentage
      },
      nextFuelingWindow: activeOrNext || null,
      windowProgress,
      dailyCarbStatus: {
        actual: Math.round(dayActualCarbs),
        target: Math.round(dayTargetCarbs),
        remaining: Math.round(dayRemainingCarbs),
        reached: dayRemainingCarbs <= 0
      },
      suggestedIntakeNow
    }
  },

  /**
   * Prefetches all severe symptom events in a local-day range (plus the 24h lookback window)
   * so multi-day loops resolve overrides in memory without per-day DB queries.
   */
  async fetchSevereSymptomEventsForRange(
    userId: string,
    startDate: Date,
    endDate: Date,
    timezone: string
  ): Promise<SevereSymptomEvent[]> {
    const rangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(startDate))
    const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(endDate))
    const lookbackStart = new Date(rangeStart.getTime() - FUELING_OVERRIDE_MS)

    const rows = await prisma.athleteJourneyEvent.findMany({
      where: {
        userId,
        timestamp: {
          gte: lookbackStart,
          lte: rangeEnd
        },
        severity: { gte: SEVERE_SYMPTOM },
        category: { in: FUELING_CATEGORIES }
      },
      orderBy: { timestamp: 'desc' },
      select: {
        category: true,
        eventType: true,
        severity: true,
        timestamp: true
      }
    })
    return (rows ?? []) as SevereSymptomEvent[]
  },

  /**
   * Preloads the 7-day lookback window needed by `getMetabolicStateForDate` in one upfront batch
   * so walking depth 0..5 never repeats per-day user/settings/nutrition/workout queries.
   */
  async preloadMetabolicStateWindow(
    userId: string,
    targetDate: Date,
    athleteOverride?: PreloadedMetabolicAthlete,
    nowOverride?: Date
  ): Promise<PreloadedMetabolicWindow | null> {
    if (typeof nutritionRepository.getForUser !== 'function') return null

    const now = nowOverride ?? new Date()
    let athlete = athleteOverride
    if (!athlete) {
      const [timezone, settings, user] = await Promise.all([
        getUserTimezone(userId),
        getUserNutritionSettings(userId),
        prisma.user.findUnique({
          where: { id: userId },
          select: METABOLIC_USER_SELECT
        })
      ])
      const weightKg = await resolveWeightKg(userId, user)
      athlete = {
        settings,
        timezone,
        weightKg,
        ftp: user?.ftp || 0,
        sportSettings: user?.sportSettings
      }
    }

    // Depth 0..5 reads days [targetDate - 6d, targetDate] (depth 4 simulates targetDate - 5d
    // and loads carryOver from targetDate - 6d).
    const windowStart = new Date(targetDate)
    windowStart.setUTCDate(targetDate.getUTCDate() - (METABOLIC_STATE_MAX_DEPTH + 1))

    const rangeStart = getStartOfLocalDateUTC(athlete.timezone, formatDateUTC(windowStart))
    const rangeEnd = getEndOfLocalDateUTC(athlete.timezone, formatDateUTC(targetDate))

    const [allNutrition, allWorkouts, allPlanned, severeEvents, races] = await Promise.all([
      nutritionRepository.getForUser(userId, {
        startDate: windowStart,
        endDate: targetDate,
        select: METABOLIC_NUTRITION_SELECT
      }),
      workoutRepository.getForUser(userId, {
        startDate: rangeStart,
        endDate: rangeEnd,
        includeDuplicates: false,
        select: METABOLIC_WORKOUT_SELECT
      }),
      plannedWorkoutRepository.list(userId, {
        startDate: windowStart,
        endDate: targetDate,
        select: METABOLIC_PLANNED_SELECT
      }),
      this.fetchSevereSymptomEventsForRange(userId, windowStart, targetDate, athlete.timezone),
      loadRaceSessions(userId, windowStart, targetDate, athlete.timezone)
    ])

    // Legacy unit tests may mock `nutritionRepository.getForUser` without a return value.
    if (!Array.isArray(allNutrition) || !Array.isArray(allWorkouts) || !Array.isArray(allPlanned)) {
      return null
    }

    const nutritionByDate = new Map<string, any>()
    for (const row of allNutrition) {
      if (row?.date) {
        nutritionByDate.set(formatDateUTC(new Date(row.date)), row)
      }
    }

    const completedByDate = new Map<string, any[]>()
    for (const workout of markRaces(allWorkouts, races)) {
      const key = getDateKey(workout.date, athlete.timezone)
      const bucket = completedByDate.get(key)
      if (bucket) bucket.push(workout)
      else completedByDate.set(key, [workout])
    }

    const plannedByDate = new Map<string, any[]>()
    for (const planned of [...markRaces(allPlanned, races), ...races]) {
      const key = formatDateUTC(new Date(planned.date))
      const bucket = plannedByDate.get(key)
      if (bucket) bucket.push(planned)
      else plannedByDate.set(key, [planned])
    }

    return {
      start: windowStart,
      athlete,
      todayLocal: getUserLocalDate(athlete.timezone),
      now,
      nutritionByDate,
      completedByDate,
      plannedByDate,
      severeEvents,
      loadCarbsAhead: this.createCarbLoader(userId, athlete, targetDate, now),
      readSavedMeals: createSavedMealReader(userId, windowStart, targetDate)
    }
  },

  /** Simulates one day from a preloaded window without issuing DB queries. */
  async simulateDayFromPreloadedWindow(
    userId: string,
    date: Date,
    startingGlycogen: number,
    startingFluid: number,
    preloaded: PreloadedMetabolicWindow
  ) {
    const {
      athlete,
      todayLocal,
      now,
      nutritionByDate,
      completedByDate,
      plannedByDate,
      severeEvents,
      loadCarbsAhead,
      readSavedMeals
    } = preloaded

    const loadDay = async (dayDate: Date, isOpenDay: boolean) => {
      const dateKey = formatDateUTC(dayDate)
      const completed = completedByDate.get(dateKey) || []
      const planned = plannedByDate.get(dateKey) || []
      const dayWorkouts = (isOpenDay ? selectRelevantWorkouts : selectClosedDayWorkouts)(
        completed,
        planned
      )
      const dayNutrition = nutritionByDate.get(dateKey) ?? null
      const record = await this.buildSimulationRecord(
        userId,
        dayDate,
        dayNutrition,
        dayWorkouts,
        athlete,
        isOpenDay,
        now,
        severeEvents,
        loadCarbsAhead,
        readSavedMeals
      )
      return { dayWorkouts, record }
    }

    const isPast = date < todayLocal
    const [day, carryOver] = await Promise.all([
      loadDay(date, !isPast),
      this.getCarryOverInto(userId, date, athlete, now, preloaded)
    ])

    return simulateEnergyDay(
      day.record,
      day.dayWorkouts,
      { ...athlete.settings, weight: athlete.weightKg },
      athlete.timezone,
      undefined,
      {
        startingGlycogenPercentage: startingGlycogen,
        startingFluidDeficit: startingFluid,
        carryOver,
        now
      }
    )
  },

  /**
   * Read-only state resolver.
   * Computes starting glycogen/fluid for target day without mutating DB records.
   * Preserves the exact depth 0..5 validation rules while loading the 7-day window once upfront.
   */
  async getMetabolicStateForDate(
    userId: string,
    targetDate: Date,
    recursionDepth: number = 0,
    preloadedWindow?: PreloadedMetabolicWindow | null
  ): Promise<{
    startingGlycogen: number
    startingFluid: number
  }> {
    let preloaded = preloadedWindow
    if (preloaded === undefined && recursionDepth === 0) {
      preloaded = await this.preloadMetabolicStateWindow(userId, targetDate)
    }

    const yesterday = new Date(targetDate)
    yesterday.setUTCDate(targetDate.getUTCDate() - 1)

    // Stored starts that don't fit the day before lead further back than the maximum depth.
    if (preloaded && yesterday < preloaded.start) preloaded = null

    const targetRecord = preloaded
      ? (preloaded.nutritionByDate.get(formatDateUTC(targetDate)) ?? null)
      : await nutritionRepository.getByDate(userId, targetDate)
    const yesterdayRecord = preloaded
      ? (preloaded.nutritionByDate.get(formatDateUTC(yesterday)) ?? null)
      : await nutritionRepository.getByDate(userId, yesterday)

    const [settings, todayLocal] = preloaded
      ? [preloaded.athlete.settings, preloaded.todayLocal]
      : await Promise.all([
          getUserNutritionSettings(userId),
          getUserTimezone(userId).then((timezone) => getUserLocalDate(timezone))
        ])
    const yesterdayDay = { record: yesterdayRecord, isOpen: yesterday >= todayLocal }
    // An ending that was not stored fits any start
    const storedHandoff =
      yesterdayRecord?.endingGlycogenPercentage == null
        ? null
        : glycogenAfter(yesterdayDay, yesterdayRecord.endingGlycogenPercentage, settings)

    if (
      targetRecord?.startingGlycogenPercentage != null &&
      targetRecord?.startingFluidDeficit != null
    ) {
      const start = {
        glycogen: targetRecord.startingGlycogenPercentage,
        fluid: targetRecord.startingFluidDeficit
      }
      const hasConsistentDbHandoff = isSameHandoff(start, {
        glycogen: storedHandoff,
        fluid: yesterdayRecord?.endingFluidDeficit
      })

      // Each day of a chain that doesn't fit would lead one more day back.
      if (recursionDepth >= METABOLIC_STATE_MAX_DEPTH && !hasConsistentDbHandoff) {
        return {
          startingGlycogen: storedHandoff ?? start.glycogen,
          startingFluid: Math.max(0, yesterdayRecord?.endingFluidDeficit ?? start.fluid)
        }
      }

      // Strong check: compare against simulated yesterday end to avoid trusting stale cached starts.
      if (recursionDepth >= 2 && hasConsistentDbHandoff) {
        return {
          startingGlycogen: targetRecord.startingGlycogenPercentage,
          startingFluid: Math.max(0, targetRecord.startingFluidDeficit)
        }
      }

      const yesterdayState = await this.getMetabolicStateForDate(
        userId,
        yesterday,
        recursionDepth + 1,
        preloaded ?? null
      )
      const { points } = preloaded
        ? await this.simulateDayFromPreloadedWindow(
            userId,
            yesterday,
            yesterdayState.startingGlycogen,
            yesterdayState.startingFluid,
            preloaded
          )
        : await this.getDailyTimeline(
            userId,
            yesterday,
            yesterdayState.startingGlycogen,
            yesterdayState.startingFluid
          )
      const lastPoint = points[points.length - 1]

      if (!lastPoint) {
        return {
          startingGlycogen: targetRecord.startingGlycogenPercentage,
          startingFluid: Math.max(0, targetRecord.startingFluidDeficit)
        }
      }

      const simulatedHandoff = glycogenAfter(yesterdayDay, lastPoint.level, settings)
      const hasConsistentSimulatedHandoff = isSameHandoff(start, {
        glycogen: simulatedHandoff,
        fluid: lastPoint.fluidDeficit
      })

      if (hasConsistentDbHandoff && hasConsistentSimulatedHandoff) {
        return {
          startingGlycogen: targetRecord.startingGlycogenPercentage,
          startingFluid: Math.max(0, targetRecord.startingFluidDeficit)
        }
      }

      return {
        startingGlycogen: simulatedHandoff,
        startingFluid: Math.max(0, lastPoint.fluidDeficit)
      }
    }

    if (recursionDepth >= METABOLIC_STATE_MAX_DEPTH) {
      return {
        startingGlycogen: storedHandoff ?? glycogenAfter(yesterdayDay, null, settings),
        startingFluid: Math.max(0, yesterdayRecord?.endingFluidDeficit ?? 0)
      }
    }

    const yesterdayState = await this.getMetabolicStateForDate(
      userId,
      yesterday,
      recursionDepth + 1,
      preloaded ?? null
    )
    const { points } = preloaded
      ? await this.simulateDayFromPreloadedWindow(
          userId,
          yesterday,
          yesterdayState.startingGlycogen,
          yesterdayState.startingFluid,
          preloaded
        )
      : await this.getDailyTimeline(
          userId,
          yesterday,
          yesterdayState.startingGlycogen,
          yesterdayState.startingFluid
        )

    const lastPoint = points[points.length - 1]
    return {
      startingGlycogen: glycogenAfter(yesterdayDay, lastPoint?.level, settings),
      startingFluid: Math.max(0, lastPoint?.fluidDeficit ?? 0)
    }
  },

  /**
   * Glycogen to expect on the morning of `date`, asked the evening before. Unlike
   * `getMetabolicStateForDate`, it assumes that the athlete still eats this evening's meals.
   */
  async getExpectedStartingGlycogen(userId: string, date: Date, now: Date = new Date()) {
    const dayBefore = new Date(date)
    dayBefore.setUTCDate(date.getUTCDate() - 1)

    const state = await this.getMetabolicStateForDate(userId, dayBefore, 1)
    const { points } = await this.simulateDayCore(
      userId,
      dayBefore,
      state.startingGlycogen,
      state.startingFluid,
      { includePlannedWorkouts: true, projectPlan: true, expectOpenMeals: true },
      now
    )

    return points[points.length - 1]?.level ?? state.startingGlycogen
  },

  /**
   * Ensures that the metabolic state (starting glycogen/fluid) is calculated for a given date.
   * If missing, it recursively (up to 7 days) finalizes previous days and persists results.
   */
  async repairMetabolicChain(
    userId: string,
    targetDate: Date,
    recursionDepth: number = 0
  ): Promise<{
    startingGlycogen: number
    startingFluid: number
  }> {
    // FAST PATH: Check if we already have a finalized starting state for this day
    const targetRecord = await nutritionRepository.getByDate(userId, targetDate)
    const yesterday = new Date(targetDate)
    yesterday.setUTCDate(targetDate.getUTCDate() - 1)
    const yesterdayRecord = await nutritionRepository.getByDate(userId, yesterday)
    const settings = await getUserNutritionSettings(userId)
    const yesterdayDay = {
      record: yesterdayRecord,
      isOpen: yesterday >= getUserLocalDate(await getUserTimezone(userId))
    }

    if (targetRecord?.startingGlycogenPercentage != null) {
      const hasConsistentHandoff = isSameHandoff(
        {
          glycogen: targetRecord.startingGlycogenPercentage,
          fluid: targetRecord.startingFluidDeficit
        },
        {
          glycogen:
            yesterdayRecord?.endingGlycogenPercentage == null
              ? null
              : glycogenAfter(yesterdayDay, yesterdayRecord.endingGlycogenPercentage, settings),
          fluid: yesterdayRecord?.endingFluidDeficit
        }
      )

      if (hasConsistentHandoff) {
        return {
          startingGlycogen: targetRecord.startingGlycogenPercentage,
          startingFluid: targetRecord.startingFluidDeficit ?? 0
        }
      }
    }

    // We prefer simulation over DB lookup to ensure dynamic continuity, but recursionDepth is an
    // unconditional cap. Without this, a targetDate far in the future keeps "yesterday" in the
    // future too (yesterday >= todayLocal stays true every level), so a future-dated call would
    // recurse once per day all the way from targetDate back to today instead of stopping at 5.
    const shouldSimulate = recursionDepth < 5

    if (shouldSimulate) {
      // 1. Get Yesterday's Starting State (recursive)
      // If we hit depth limit, this next call will fall back to DB lookup or default
      const yesterdayState = await this.repairMetabolicChain(userId, yesterday, recursionDepth + 1)

      let endingGlycogen = yesterdayState.startingGlycogen
      let currentFluid = yesterdayState.startingFluid

      // 2. Simulate Yesterday to get its Ending State (which is Target's Starting State)
      // Using centralized getDailyTimeline logic
      const { points } = await this.getDailyTimeline(
        userId,
        yesterday,
        endingGlycogen,
        currentFluid
      )

      const lastPoint = points[points.length - 1]
      if (lastPoint) {
        endingGlycogen = lastPoint.level
        currentFluid = Math.max(0, lastPoint.fluidDeficit)
      }
      const currentGlycogen = glycogenAfter(yesterdayDay, endingGlycogen, settings)

      // PERSISTENCE: Link the chain
      // Upsert (keyed on the userId+date unique constraint) rather than a plain create, so
      // overlapping repair calls racing to persist the same missing day don't fail on the
      // @@unique([userId, date]) constraint.
      // 1. Update Yesterday's Ending State
      await nutritionRepository.upsert(
        userId,
        yesterday,
        {
          userId,
          date: yesterday,
          endingGlycogenPercentage: endingGlycogen,
          endingFluidDeficit: currentFluid,
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0
        },
        {
          endingGlycogenPercentage: endingGlycogen,
          endingFluidDeficit: currentFluid
        }
      )

      // 2. Update Today's Starting State
      await nutritionRepository.upsert(
        userId,
        targetDate,
        {
          userId,
          date: targetDate,
          startingGlycogenPercentage: currentGlycogen,
          startingFluidDeficit: currentFluid,
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0
        },
        {
          startingGlycogenPercentage: currentGlycogen,
          startingFluidDeficit: currentFluid
        }
      )

      return {
        startingGlycogen: currentGlycogen,
        startingFluid: currentFluid
      }
    }

    // BASE CASE: Recursion limit reached or we decided to trust DB (e.g. deep past)
    const endingFluid = yesterdayRecord?.endingFluidDeficit ?? 0

    return {
      startingGlycogen: glycogenAfter(
        yesterdayDay,
        yesterdayRecord?.endingGlycogenPercentage,
        settings
      ),
      startingFluid: Math.max(0, endingFluid)
    }
  },

  /**
   * Calculates and saves the ending metabolic state for a specific day.
   */
  async finalizeDay(userId: string, date: Date) {
    const timezone = await getUserTimezone(userId)
    const settings = await getUserNutritionSettings(userId)

    // 1. Get current day's record
    let record = await nutritionRepository.getByDate(userId, date)
    if (!record) {
      // Create empty record if missing to anchor the chain
      record = await nutritionRepository.create({
        userId,
        date,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0
      })
    }

    // 2. Get Starting State (from day before)
    const yesterday = new Date(date)
    yesterday.setUTCDate(date.getUTCDate() - 1)
    const yesterdayRecord = await nutritionRepository.getByDate(userId, yesterday)

    const prevEndingFluid = yesterdayRecord?.endingFluidDeficit ?? 0

    const startingGlycogen = glycogenAfter(
      { record: yesterdayRecord, isOpen: yesterday >= getUserLocalDate(timezone) },
      yesterdayRecord?.endingGlycogenPercentage,
      settings
    )

    // 3. Run Simulation - "finalized" mode (CW-76): completed workouts and real logged nutrition
    // only. This is the same core `getDailyTimeline` uses once a day is in the past, so the ending
    // state persisted here for tomorrow's handoff agrees with what a timeline read for this same
    // day would show - no planned-but-uncompleted ghost workouts, no synthetic meal projection.
    const { points: timeline } = await this.simulateDayCore(
      userId,
      date,
      startingGlycogen,
      prevEndingFluid,
      { includePlannedWorkouts: false, projectPlan: false }
    )

    const lastPoint = timeline[timeline.length - 1]
    if (lastPoint) {
      await nutritionRepository.update(record.id, {
        endingGlycogenPercentage: lastPoint.level,
        endingFluidDeficit: lastPoint.fluidDeficit
      })

      // 4. Trigger Alerts if Today is the target
      const todayLocal = getUserLocalDate(timezone)
      if (date.toISOString().split('T')[0] === todayLocal.toISOString().split('T')[0]) {
        await this.checkCriticalAlerts(userId, startingGlycogen, date)
      }
    }
    return lastPoint
  },

  /**
   * Closes ended days again after food or completed workouts changed on the given calendar days: from
   * the earliest of them through yesterday, oldest first, because each day starts from the one
   * before. Only days that were closed already, and a changed day with a log shortly before one of
   * them, with the days in between: the nightly run closes those after the last closed day only. A
   * change from longer ago than `RECLOSE_DAYS` is left alone: hardly anything of it is left in the days that count now.
   * Never throws.
   */
  async recloseDays(userId: string, changedDays: Date[]) {
    try {
      const today = getUserLocalDate(await getUserTimezone(userId))
      const oldest = addDays(today, -RECLOSE_DAYS)
      const ended = changedDays.filter((day) => day >= oldest && day < today)
      if (ended.length === 0) return

      const lastChanged = Math.max(...ended.map((day) => day.getTime()))
      // Two of these at once could store what one of them read before the other's change.
      await withFuelingPlanLock(userId, async () => {
        const rows = await nutritionRepository.getForUser(userId, {
          startDate: new Date(Math.min(...ended.map((day) => day.getTime()))),
          endDate: addDays(today, -1),
          select: { date: true, endingGlycogenPercentage: true, endingFluidDeficit: true }
        })
        const closed = rows
          .filter((row) => row.endingGlycogenPercentage != null)
          .sort((a, b) => a.date.getTime() - b.date.getTime())
        const endings = new Map(closed.map((row) => [row.date.getTime(), row]))
        const logged = new Set(rows.map((row) => row.date.getTime()))
        const toClose = new Set(endings.keys())
        for (const day of ended) {
          const next = closed.find((row) => row.date > day)
          if (!next || endings.has(day.getTime()) || !logged.has(day.getTime())) continue
          if (next.date > addDays(day, MAX_UNCLOSED_DAYS)) continue
          for (let date = day; date < next.date; date = addDays(date, 1)) {
            toClose.add(date.getTime())
          }
        }
        for (const time of [...toClose].sort((a, b) => a - b)) {
          const ending = await this.finalizeDay(userId, new Date(time))
          const row = endings.get(time)
          const isSame =
            ending &&
            row &&
            Math.abs(ending.level - row.endingGlycogenPercentage!) < SAME_ENDING &&
            Math.abs(ending.fluidDeficit - (row.endingFluidDeficit ?? 0)) < SAME_ENDING
          // The days after it start as before. The day after a changed one is always closed again:
          // it can also have food in the gut that the ending of the changed day does not show.
          if (isSame && time > lastChanged) break
        }
      })
    } catch (error) {
      // The change itself and the targets of its day are saved.
      console.error('[MetabolicService] Failed to close ended days again', { userId, error })
    }
  },

  /**
   * Generates a multi-day predictive wave (historical + current + future).
   */
  async generateExtendedWave(userId: string, daysAhead: number = 3) {
    // Defensive (CW-73): a non-finite daysAhead would silently produce an Invalid Date end bound.
    // The span itself is bounded by getWaveRange below.
    if (!Number.isFinite(daysAhead) || daysAhead < 0) {
      throw createError({
        statusCode: 400,
        message: 'daysAhead must be a non-negative number'
      })
    }

    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)
    const startDate = new Date(today)
    startDate.setUTCDate(today.getUTCDate() - 1) // Start from yesterday for context

    const endDate = new Date(today)
    endDate.setUTCDate(today.getUTCDate() + daysAhead)

    return this.getWaveRange(userId, startDate, endDate)
  },

  /**
   * Canonical range-based wave generator.
   * This is the single computation path for activity sparkline and extended wave charts.
   */
  async getWaveRange(
    userId: string,
    startDate: Date,
    endDate: Date,
    preloaded?: PreloadedMetabolicRangeData
  ) {
    // Defensive bounds (CW-73). Every caller is expected to validate its own input, but this is the
    // one place all wave computation funnels through, so an unbounded range must never get past it.
    if (
      !(startDate instanceof Date) ||
      !(endDate instanceof Date) ||
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime())
    ) {
      throw createError({
        statusCode: 400,
        message: 'getWaveRange requires valid start and end dates'
      })
    }

    if (endDate.getTime() < startDate.getTime()) {
      throw createError({
        statusCode: 400,
        message: 'getWaveRange requires endDate to be on or after startDate'
      })
    }

    const spanDays = waveRangeSpanDays(startDate, endDate)
    if (spanDays > MAX_WAVE_RANGE_SPAN_DAYS) {
      throw createError({
        statusCode: 400,
        message: `Requested wave range of ${spanDays} days exceeds the maximum of ${MAX_WAVE_RANGE_SPAN_DAYS} days`
      })
    }

    const [timezone, settings, user] = await Promise.all([
      preloaded?.timezone !== undefined
        ? Promise.resolve(preloaded.timezone)
        : getUserTimezone(userId),
      preloaded?.settings !== undefined
        ? Promise.resolve(preloaded.settings)
        : getUserNutritionSettings(userId),
      preloaded?.user !== undefined
        ? Promise.resolve(preloaded.user)
        : prisma.user.findUnique({
            where: { id: userId },
            select: METABOLIC_USER_SELECT
          })
    ])

    const weightKg =
      preloaded?.weightKg !== undefined ? preloaded.weightKg : await resolveWeightKg(userId, user)
    const athlete = {
      settings,
      timezone,
      weightKg,
      ftp: user?.ftp || 0,
      sportSettings: user?.sportSettings
    }
    const now = new Date()

    const todayKey = formatDateUTC(getUserLocalDate(timezone))
    const allPoints: any[] = []
    const allWorkoutsInRange: any[] = []

    // 1. Fetch range data, starting state, carry-over, and severe symptoms in parallel
    const rangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(startDate))
    const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(endDate))

    const preloadedStartWindow = await this.preloadMetabolicStateWindow(
      userId,
      startDate,
      athlete,
      now
    )

    const [
      firstDayState,
      carryOverInitial,
      allNutrition,
      allWorkouts,
      allPlanned,
      journeyEvents,
      severeEvents,
      races
    ] = await Promise.all([
      this.getMetabolicStateForDate(userId, startDate, 0, preloadedStartWindow),
      this.getCarryOverInto(userId, startDate, athlete, now, preloadedStartWindow),
      nutritionRepository.getForUser(userId, {
        startDate,
        endDate,
        select: METABOLIC_NUTRITION_SELECT
      }),
      workoutRepository.getForUser(userId, {
        startDate: rangeStart,
        endDate: rangeEnd,
        includeDuplicates: false,
        select: METABOLIC_WORKOUT_SELECT
      }),
      plannedWorkoutRepository.list(userId, {
        startDate,
        endDate,
        select: METABOLIC_PLANNED_SELECT
      }),
      prisma.athleteJourneyEvent.findMany({
        where: {
          userId,
          timestamp: {
            gte: rangeStart,
            lte: rangeEnd
          }
        },
        orderBy: { timestamp: 'asc' }
      }),
      this.fetchSevereSymptomEventsForRange(userId, startDate, endDate, timezone),
      loadRaceSessions(userId, startDate, endDate, timezone)
    ])

    const loadCarbsAhead = this.createCarbLoader(userId, athlete, endDate, now)
    const readSavedMeals = createSavedMealReader(userId, startDate, endDate)
    let currentStartingGlycogen = firstDayState.startingGlycogen
    let currentStartingFluid = firstDayState.startingFluid
    let carryOver = carryOverInitial

    const nutritionMap = new Map()
    allNutrition.forEach((n) => nutritionMap.set(n.date.toISOString().split('T')[0] as string, n))

    const workoutsByDate = new Map<string, any[]>()

    const addWorkout = (w: any, key: string) => {
      if (!workoutsByDate.has(key)) workoutsByDate.set(key, [])
      workoutsByDate.get(key)!.push(w)
    }

    // CW-84: Workout.date is a real timestamp, so it must be bucketed by the user's local
    // calendar day (not the UTC date) - otherwise a late-night or early-morning session shifts
    // onto the wrong day's glycogen simulation.
    markRaces(allWorkouts, races).forEach((w) => addWorkout(w, getDateKey(w.date, timezone)))
    // CW-76: a day that has already ended is reconstructed from what actually happened, not from a
    // session that was planned but never completed - the same policy `finalizeDay` and
    // `getDailyTimeline` use for a past day. Only today-or-later keeps planned-but-uncompleted
    // ("ghost") workouts, since those days still need a projection for hours that have not
    // happened yet.
    // PlannedWorkout.date is a @db.Date column (a calendar date, not a timestamp), so it is
    // already keyed by day and does not need timezone conversion.
    for (const [key, planned] of groupByKey(
      [...markRaces(allPlanned as any[], races), ...races],
      (p) => formatDateUTC(p.date)
    )) {
      const recorded = workoutsByDate.get(key) || []
      unrecordedSessions(recorded, planned)
        .filter((p) => key >= todayKey || isMarkedDone(p))
        .forEach((p) => addWorkout(p, key))
    }

    const daysDiff = Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24))
    for (let i = 0; i <= daysDiff; i++) {
      const date = new Date(startDate)
      date.setUTCDate(startDate.getUTCDate() + i)
      const dateStr = formatDateUTC(date)
      const dataType =
        dateStr < todayKey ? 'historical' : dateStr === todayKey ? 'current' : 'future'

      const dayNutrition = nutritionMap.get(dateStr)
      const dayWorkouts = workoutsByDate.get(dateStr) || []

      dayWorkouts.filter(isExercise).forEach((w) => {
        allWorkoutsInRange.push({
          id: w.id,
          title: w.title,
          type: w.type,
          date: w.date,
          startTime: new Date(getWorkoutDate(w, timezone)),
          durationSec: resolveWorkoutDurationMin(w) * 60,
          intensity: w.intensity || w.workIntensity || DEFAULT_WORKOUT_INTENSITY,
          source: w.completed !== undefined ? 'planned' : 'completed'
        })
      })

      const isOpenDay = dataType !== 'historical'
      const day = simulateEnergyDay(
        await this.buildSimulationRecord(
          userId,
          date,
          dayNutrition,
          dayWorkouts,
          athlete,
          isOpenDay,
          now,
          severeEvents,
          loadCarbsAhead,
          readSavedMeals
        ),
        dayWorkouts,
        { ...settings, weight: weightKg }, // Inject converted weight
        timezone,
        undefined,
        {
          startingGlycogenPercentage: currentStartingGlycogen,
          startingFluidDeficit: currentStartingFluid,
          carryOver,
          now
        }
      )
      const { points } = day
      carryOver = day.carryOver

      allPoints.push(
        ...points.map((p) => ({
          ...p,
          dateKey: dateStr,
          dataType
        }))
      )

      const lastPoint = points[points.length - 1]
      if (lastPoint) {
        // A day nobody logged food on tells us nothing about what was eaten, so its drained ending
        // must not be carried forward as if it were measured - three unlogged days in a row would
        // otherwise leave an athlete permanently empty however well they actually ate. Days with
        // real intake data are trusted in full, including ending at zero.
        currentStartingGlycogen = glycogenAfter(
          { record: dayNutrition, isOpen: isOpenDay },
          lastPoint.level,
          settings
        )
        currentStartingFluid = lastPoint.fluidDeficit
      } else {
        currentStartingGlycogen = glycogenAfter({ record: null, isOpen: false }, null, settings)
        currentStartingFluid = 0
      }
    }

    return {
      points: allPoints,
      journeyEvents,
      workouts: allWorkoutsInRange,
      currentHydrationDebtMl: getCurrentHydrationDebtMl(
        allPoints,
        now,
        nutritionMap.get(todayKey)?.hydrationResetAt
      )
    }
  },

  /** What the day before `date` left unfinished at midnight. */
  async getCarryOverInto(
    userId: string,
    date: Date,
    athlete: { settings: any; timezone: string; weightKg: number; ftp: number },
    now: Date,
    preloadedWindow?: PreloadedMetabolicWindow | null
  ): Promise<DayCarryOver> {
    const dayBefore = new Date(date)
    dayBefore.setUTCDate(date.getUTCDate() - 1)
    const isOpenDay = dayBefore >= getUserLocalDate(athlete.timezone)

    let record: any
    let dayWorkouts: any[]

    if (preloadedWindow && dayBefore >= preloadedWindow.start) {
      const dateKey = formatDateUTC(dayBefore)
      const completed = preloadedWindow.completedByDate.get(dateKey) || []
      const planned = preloadedWindow.plannedByDate.get(dateKey) || []
      dayWorkouts = (isOpenDay ? selectRelevantWorkouts : selectClosedDayWorkouts)(
        completed,
        planned
      )
      const dayNutrition = preloadedWindow.nutritionByDate.get(dateKey) ?? null
      record = await this.buildSimulationRecord(
        userId,
        dayBefore,
        dayNutrition,
        dayWorkouts,
        athlete,
        isOpenDay,
        now,
        preloadedWindow.severeEvents,
        preloadedWindow.loadCarbsAhead,
        preloadedWindow.readSavedMeals
      )
    } else {
      const loaded = await this.loadSimulationDay(
        userId,
        dayBefore,
        athlete,
        { includePlannedWorkouts: isOpenDay, projectPlan: isOpenDay },
        now
      )
      record = loaded.record
      dayWorkouts = loaded.dayWorkouts
    }

    const workouts = await this.getWorkoutsGoingInto(userId, dayBefore, athlete, preloadedWindow)
    return simulateEnergyDay(
      record,
      dayWorkouts,
      { ...athlete.settings, weight: athlete.weightKg },
      athlete.timezone,
      undefined,
      { now, carryOver: { workouts, meals: [], gutCarbs: 0, gutKcal: 0 } }
    ).carryOver
  },

  /** The sessions of earlier days that still go on when `date` begins. */
  async getWorkoutsGoingInto(
    userId: string,
    date: Date,
    athlete: { settings: any; timezone: string; weightKg: number },
    preloadedWindow?: PreloadedMetabolicWindow | null
  ): Promise<DayCarryOver['workouts']> {
    const { settings, timezone, weightKg } = athlete
    const from = addDays(date, -MAX_WORKOUT_DAYS)
    const lastDay = addDays(date, -1)
    const dayStart = getStartOfLocalDateUTC(timezone, formatDateUTC(date))

    let completedByDate = preloadedWindow?.completedByDate
    let plannedByDate = preloadedWindow?.plannedByDate
    if (!preloadedWindow || date < preloadedWindow.start) {
      const [completed, planned, races] = await Promise.all([
        workoutRepository.getForUser(userId, {
          startDate: getStartOfLocalDateUTC(timezone, formatDateUTC(from)),
          endDate: getEndOfLocalDateUTC(timezone, formatDateUTC(lastDay)),
          includeDuplicates: false,
          select: METABOLIC_WORKOUT_SELECT
        }),
        plannedWorkoutRepository.list(userId, {
          startDate: from,
          endDate: lastDay,
          select: METABOLIC_PLANNED_SELECT
        }),
        loadRaceSessions(userId, from, lastDay, timezone)
      ])
      completedByDate = groupByKey(markRaces(completed as any[], races), (w) =>
        getDateKey(w.date, timezone)
      )
      plannedByDate = groupByKey([...markRaces(planned as any[], races), ...races], (p) =>
        formatDateUTC(p.date)
      )
    }

    const todayLocal = getUserLocalDate(timezone)
    const sessions = Array.from({ length: MAX_WORKOUT_DAYS }, (_, index) => {
      const day = addDays(from, index)
      const key = formatDateUTC(day)
      return (day >= todayLocal ? selectRelevantWorkouts : selectClosedDayWorkouts)(
        completedByDate?.get(key) ?? [],
        plannedByDate?.get(key) ?? []
      )
    }).flat()
    return toWorkoutEvents(sessions, { ...settings, weight: weightKg }, timezone).filter(
      ({ start, end }) => start < dayStart && end > dayStart
    )
  },

  /**
   * Builds the `FuelingProfile` passed to `buildDayFuelingPlan`.
   *
   * Shared by `calculateFuelingPlanForDate` and `calculateFuelingPlansForRange` (CW-83) so the two
   * cannot drift apart - it depends only on the user's settings/weight/ftp, none of which vary
   * across a date range, which is exactly why the range version fetches them once instead of once
   * per day.
   */
  buildFuelingProfile(
    settings: any,
    weightKg: number,
    ftp: number,
    sportSettings?: FuelingProfile['sportSettings']
  ) {
    return {
      weight: weightKg,
      ftp: ftp || 0,
      sportSettings,
      currentCarbMax: settings.currentCarbMax,
      sodiumTarget: settings.sodiumTarget,
      sweatRate: settings.sweatRate ?? undefined,
      preWorkoutWindow: settings.preWorkoutWindow,
      postWorkoutWindow: settings.postWorkoutWindow,
      fuelingSensitivity: settings.fuelingSensitivity,
      carbScalingFactor: settings.carbScalingFactor,
      fuelState1Trigger: settings.fuelState1Trigger,
      fuelState1Min: settings.fuelState1Min,
      fuelState1Max: settings.fuelState1Max,
      fuelState2Trigger: settings.fuelState2Trigger,
      fuelState2Min: settings.fuelState2Min,
      fuelState2Max: settings.fuelState2Max,
      fuelState3Min: settings.fuelState3Min,
      fuelState3Max: settings.fuelState3Max,
      bmr: settings.bmr ?? 1600,
      activityLevel: settings.activityLevel || 'ACTIVE',
      baseCaloriesMode: (settings.baseCaloriesMode === 'MANUAL_NON_EXERCISE'
        ? 'MANUAL_NON_EXERCISE'
        : 'AUTO') as 'AUTO' | 'MANUAL_NON_EXERCISE',
      nonExerciseBaseCalories: settings.nonExerciseBaseCalories ?? undefined,
      targetAdjustmentPercent: settings.targetAdjustmentPercent ?? 0,
      baseProteinPerKg: settings.baseProteinPerKg,
      baseFatPerKg: settings.baseFatPerKg,
      dietaryConstraints: dietaryConstraintValues(settings),
      enabledSupplements: settings.enabledSupplements ?? undefined
    }
  },

  /**
   * Turns a day's completed + planned workouts into the workout contexts `buildDayFuelingPlan`
   * expects. Shared by `calculateFuelingPlanForDate` and `calculateFuelingPlansForRange` (CW-83).
   */
  resolveDayWorkoutContexts(
    completedWorkouts: any[],
    plannedWorkouts: any[],
    timezone: string
  ): any[] {
    const contexts: any[] = []
    const remainingPlanned = unrecordedSessions(completedWorkouts, plannedWorkouts)

    for (const completed of completedWorkouts) {
      contexts.push({
        id: completed.id,
        title: completed.title || 'Completed Workout',
        durationSec: completed.durationSec || 0,
        type: completed.type || 'Workout',
        source: completed.source || 'completed',
        date: completed.date,
        startTime: new Date(getWorkoutDate(completed, timezone)),
        // Windows keep naming the planned session once it is completed.
        plannedWorkoutId: completed.plannedWorkoutId,
        durationHours: (completed.durationSec || 0) / 3600,
        intensity: completed.intensity || DEFAULT_WORKOUT_INTENSITY,
        // An impossible intensity is only recognized next to the load.
        tss: completed.tss,
        calories: completed.calories,
        kilojoules: completed.kilojoules,
        // Calories that the athlete cleared stay empty
        manuallyEditedFields: completed.manuallyEditedFields,
        avgTemp: completed.avgTemp,
        strategyOverride: completed.plannedWorkout?.fuelingStrategy || undefined,
        isRace: completed.isRace || isRace(completed.type, completed.plannedWorkout?.category),
        raceDurationSec: completed.raceDurationSec
      })
    }

    for (const work of remainingPlanned) {
      contexts.push({
        ...work,
        source: 'planned',
        // The same hour as in the simulation, also for a session without a start time
        startTime: new Date(getWorkoutDate({ ...work, source: 'planned' }, timezone)),
        durationHours: (work.durationSec || 0) / 3600,
        intensity: work.workIntensity || DEFAULT_WORKOUT_INTENSITY,
        strategyOverride: work.fuelingStrategy || undefined,
        isRace: work.isRace || isRace(work.type, work.category)
      })
    }

    return contexts
  },

  /**
   * Resolves the day's meal-pattern slots into absolute times. Shared by
   * `calculateFuelingPlanForDate` and `calculateFuelingPlansForRange` (CW-83).
   */
  resolveDayMealSlots(
    settings: any,
    targetDateStart: Date,
    timezone: string
  ): { name: string; at: Date }[] {
    // Meal-pattern slots become the day's DAILY_BASE windows, so that baseline eating is planned
    // on rest days too rather than leaving the day with no windows at all.
    const mealPattern =
      Array.isArray(settings.mealPattern) && settings.mealPattern.length > 0
        ? (settings.mealPattern as any[])
        : [
            { name: 'Breakfast', time: '08:00' },
            { name: 'Lunch', time: '13:00' },
            { name: 'Dinner', time: '19:00' }
          ]

    return mealPattern
      .map((slot: any) => {
        const name = typeof slot?.name === 'string' && slot.name.trim() ? slot.name.trim() : 'Meal'
        const at = buildZonedDateTimeFromUtcDate(targetDateStart, slot?.time, timezone, 12, 0)
        return at instanceof Date && !Number.isNaN(at.getTime()) ? { name, at } : null
      })
      .filter((slot): slot is { name: string; at: Date } => slot !== null)
  },

  /**
   * Builds the final serialized fueling plan for one day from already-resolved inputs (profile,
   * workout contexts, meal slots, symptom override). Pure given its inputs - no fetching - so it is
   * the single place `calculateFuelingPlanForDate` and `calculateFuelingPlansForRange` (CW-83) both
   * call, guaranteeing they can never compute a day's plan differently.
   */
  buildFuelingPlanFromContexts(
    profile: any,
    contexts: any[],
    targetDateStart: Date,
    mealSlots: { name: string; at: Date }[],
    dayOverride: FuelingOverride | null,
    timezone: string,
    /** The stored day. Where it is locked by hand, its targets are kept. */
    nutrition?: any
  ) {
    // A rescue strategy is for the sessions whose fueling falls into its 24 hours. A day that only
    // has other sessions is planned as usual.
    const isRescued = (context: any) => {
      if (!dayOverride?.strategy) return false
      const start = new Date(context.startTime).getTime()
      const from = start - (profile.preWorkoutWindow ?? 90) * 60000
      const until =
        start + (context.durationSec || 0) * 1000 + (profile.postWorkoutWindow ?? 60) * 60000
      return from < dayOverride.activeUntil.getTime() && until > dayOverride.activeFrom.getTime()
    }
    const sessions = contexts.filter((c) => c.type !== 'Rest' && (c.durationSec || 0) > 0)
    const override =
      dayOverride?.strategy && sessions.length > 0 && !sessions.some(isRescued) ? null : dayOverride

    const dayPlan = buildDayFuelingPlan(
      profile,
      contexts.map((context) =>
        isRescued(context) ? { ...context, strategyOverride: dayOverride?.strategy } : context
      ),
      {
        date: targetDateStart,
        mealSlots,
        carbAdjustment: override?.carbAdjustment ?? 1,
        ...(nutrition?.isManualLock && {
          dailyTargets: {
            carbs: nutrition.carbsGoal,
            protein: nutrition.proteinGoal,
            fat: nutrition.fatGoal
          }
        })
      }
    )

    const labelledWindows = dayPlan.windows.map((w) => ({
      ...w,
      label: this.buildWindowLabel(w, timezone)
    }))

    const uniqueNotes = Array.from(new Set([...dayPlan.notes, ...(override?.notes || [])]))
    const macroCalories = dayPlan.dailyTotals.calories
    const energyTarget = dayPlan.dailyTotals.baseCalories + dayPlan.dailyTotals.activityCalories
    // Not less than the meals add up to, but on a rest day not more than is spent either
    const calories = Math.max(
      energyTarget + dayPlan.dailyTotals.adjustmentCalories,
      // Losing weight never goes below resting needs
      Math.min(energyTarget, profile.bmr || 0),
      dayPlan.dailyTotals.activityCalories > 0
        ? macroCalories
        : Math.min(energyTarget, macroCalories)
    )

    return withLockedTargets(
      {
        windows: labelledWindows,
        notes: uniqueNotes,
        dailyTotals: {
          ...dayPlan.dailyTotals,
          calories,
          isRescueProtocol: override?.isRescueProtocol || false
        }
      },
      nutrition
    )
  },

  /**
   * The symptom override for one calendar day: the one active right now for today, the one still
   * active at its first moment for a day to come, and any active on it for a past day.
   */
  async getDayFuelingOverride(
    userId: string,
    date: Date,
    timezone: string,
    now: Date,
    preloadedSevereEvents?: readonly SevereSymptomEvent[]
  ) {
    const dateKey = formatDateUTC(date)
    const dayStart = getStartOfLocalDateUTC(timezone, dateKey)
    const dayEnd = getEndOfLocalDateUTC(timezone, dateKey)

    if (dayStart.getTime() > now.getTime() + FUELING_OVERRIDE_MS) return null
    if (preloadedSevereEvents !== undefined) {
      if (now < dayStart) return resolveFuelingOverrideFromEvents(preloadedSevereEvents, dayStart)
      if (now > dayEnd)
        return resolveFuelingOverrideFromEvents(preloadedSevereEvents, dayStart, dayEnd)
      return resolveFuelingOverrideFromEvents(preloadedSevereEvents, now)
    }
    if (now < dayStart) return remediationService.getActiveFuelingOverride(userId, dayStart)
    if (now > dayEnd) return remediationService.getActiveFuelingOverride(userId, dayStart, dayEnd)
    return remediationService.getActiveFuelingOverride(userId, now)
  },

  /** New windows replace the stored ones, so the weekly plan follows and its meals are marked. */
  async keepSavedMeals(userId: string, dateKey: string, plan: { windows: any[] }) {
    try {
      const mealPlan = await nutritionPlanService.findPlanForDate(userId, dateKey)
      if (mealPlan) {
        await nutritionPlanService.followDayPlan(userId, mealPlan, dateKey, plan)
        plan.windows = nutritionPlanService.markSavedMeals(plan.windows, mealPlan.meals || [])
      }
    } catch (err) {
      console.warn('[metabolicService] Could not mark the saved meals:', err)
    }
  },

  /**
   * Stores the plan of a day with its targets, and the saved meals that belong to its windows.
   * `read` is the day as it was before anything the plan is made from was read, null without one.
   * Returns false, without storing the plan, when the day was written since: it can hold a plan made
   * from newer workouts, or be locked by the athlete.
   */
  async saveFuelingPlan(
    userId: string,
    date: Date,
    plan: { windows: any[]; dailyTotals: any },
    read?: { updatedAt: Date } | null
  ): Promise<boolean> {
    const stored = await nutritionRepository.getByDate(userId, date)
    if (read !== undefined && stored?.updatedAt?.getTime() !== read?.updatedAt?.getTime()) {
      return false
    }
    await this.keepSavedMeals(userId, formatDateUTC(date), plan)
    const data = {
      fuelingPlan: plan as any,
      caloriesGoal: plan.dailyTotals.calories,
      carbsGoal: plan.dailyTotals.carbs,
      proteinGoal: plan.dailyTotals.protein,
      fatGoal: plan.dailyTotals.fat
    }
    const saved = await nutritionRepository.saveWithVersionCheck(userId, date, stored, data, 'AI')
    if (saved === CONCURRENT_UPDATE_CONFLICT) return false

    // A meal can be locked or unlocked between the marking and the write.
    try {
      await nutritionPlanService.syncNutritionLocksForDate(userId, date)
    } catch (err) {
      console.warn('[metabolicService] Could not mark the saved meals again:', err)
    }
    return true
  },

  /**
   * Recalculates and saves the fueling plan of the user's local day that contains a completed
   * workout, and closes the ended days from it on again. `Workout.date` is an instant, while `calculateFuelingPlanForDate` takes a calendar day.
   */
  async refreshFuelingPlanForWorkout(userId: string, workoutDate: Date) {
    const localDate = getUserLocalDate(await getUserTimezone(userId), workoutDate)
    const result = await this.calculateFuelingPlanForDate(userId, localDate, { persist: true })
    await this.recloseDays(userId, [localDate])
    return result
  },

  /**
   * Computes a daily fueling plan synchronously.
   * Optional persistence keeps backward compatibility while enabling real-time on-demand generation.
   *
   * Windows are built for the day as a whole (see buildDayFuelingPlan), so overlapping sessions
   * share a single pre/post window instead of each emitting their own.
   */
  async calculateFuelingPlanForDate(
    userId: string,
    date: Date,
    options: { persist?: boolean } = {}
  ) {
    const persist = options.persist ?? true
    const calculate = () => this.calculateDayFuelingPlan(userId, date, persist)
    return persist ? withFuelingPlanLock(userId, calculate) : calculate()
  },

  /** The work of `calculateFuelingPlanForDate`, which holds the lock for a plan that is stored. */
  async calculateDayFuelingPlan(userId: string, date: Date, persist: boolean) {
    const day = new Date(date)
    day.setUTCHours(0, 0, 0, 0)
    for (let attempt = 1; attempt <= MAX_FUELING_SAVES; attempt++) {
      const { read, ...result } = await this.buildDayFuelingPlanForDate(userId, date, persist)
      if (!persist || result.skipped) return result
      if (await this.saveFuelingPlan(userId, day, result.plan as any, read)) return result
    }
    throw new Error(`The nutrition day ${formatDateUTC(day)} kept changing while it was planned`)
  },

  /** Calculates one day from what is stored now, without saving it. */
  async buildDayFuelingPlanForDate(userId: string, date: Date, persist: boolean) {
    const targetDateStart = new Date(date)
    targetDateStart.setUTCHours(0, 0, 0, 0)
    // The big days after this one can move carbohydrate to it
    const lastDate = addDays(targetDateStart, CARB_LOADING_DAYS)
    const lastDateEnd = new Date(lastDate)
    lastDateEnd.setUTCHours(23, 59, 59, 999)

    // Before everything else, so that a save notices whatever was calculated since
    const existingNutrition = await nutritionRepository.getByDate(userId, targetDateStart)
    if (
      existingNutrition &&
      ((persist && existingNutrition.isManualLock) || hasLockedPlan(existingNutrition))
    ) {
      return {
        success: true,
        skipped: true,
        reason: 'MANUAL_LOCK',
        plan: withLockedTargets(existingNutrition.fuelingPlan as any, existingNutrition),
        read: existingNutrition
      }
    }

    const settings = await getUserNutritionSettings(userId)
    const timezone = await getUserTimezone(userId)
    // Workout.date is an instant, so completed workouts are bounded by the user's local day.
    // Planned workouts are date-only and keep the UTC bounds.
    const dateKey = formatDateUTC(targetDateStart)
    const [allPlanned, allCompleted, races] = await Promise.all([
      prisma.plannedWorkout.findMany({
        where: {
          userId,
          date: {
            gte: targetDateStart,
            lte: lastDateEnd
          },
          // Never null: the column defaults to PENDING
          completionStatus: { not: 'SKIPPED' },
          // A session marked done without an activity still needs its fuel
          completedWorkouts: {
            none: { isDuplicate: false }
          }
        },
        orderBy: { date: 'asc' },
        select: METABOLIC_PLANNED_SELECT
      }),
      prisma.workout.findMany({
        where: {
          userId,
          isDuplicate: false,
          date: {
            gte: getStartOfLocalDateUTC(timezone, dateKey),
            lte: getEndOfLocalDateUTC(timezone, formatDateUTC(lastDate))
          }
        },
        orderBy: { date: 'asc' },
        select: METABOLIC_WORKOUT_SELECT
      }),
      loadRaceSessions(userId, targetDateStart, lastDate, timezone)
    ])
    const now = new Date()
    const completedByDate = groupByKey(markRaces(allCompleted, races), (w) =>
      getTimestampDateKey(w.date, timezone)
    )
    const plannedByDate = withoutMissedSessions(
      groupByKey([...markRaces(allPlanned as any[], races), ...races], (w) =>
        formatDateUTC(w.date)
      ),
      completedByDate,
      getUserLocalDate(timezone, now)
    )

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: METABOLIC_USER_SELECT
    })

    const weightKg = await resolveWeightKg(userId, user)

    const profile = this.buildFuelingProfile(
      settings,
      weightKg,
      user?.ftp || 0,
      user?.sportSettings
    )

    // Check for symptom-based overrides
    const override = await this.getDayFuelingOverride(userId, targetDateStart, timezone, now)
    const contexts = this.resolveDayWorkoutContexts(
      completedByDate.get(dateKey) || [],
      plannedByDate.get(dateKey) || [],
      timezone
    )
    const mealSlots = this.resolveDayMealSlots(settings, targetDateStart, timezone)

    const athlete = {
      settings,
      timezone,
      weightKg,
      ftp: user?.ftp || 0,
      sportSettings: user?.sportSettings
    }
    const loadCarbsAhead = this.createCarbLoader(userId, athlete, targetDateStart, now, {
      completedByDate,
      plannedByDate
    })
    const dayPlan = this.buildFuelingPlanFromContexts(
      profile,
      contexts,
      targetDateStart,
      mealSlots,
      override,
      timezone,
      existingNutrition
    )
    const finalPlan = existingNutrition?.isManualLock
      ? dayPlan
      : await loadCarbsAhead(targetDateStart, dayPlan)

    return {
      success: true,
      skipped: false,
      plan: finalPlan,
      read: existingNutrition
    }
  },

  /**
   * Batched, range-based counterpart to `calculateFuelingPlanForDate` (CW-83).
   *
   * `calculateFuelingPlanForDate` independently re-fetches the user's timezone, nutrition settings,
   * weight and that single day's workouts on every call. Looping it once per day - as
   * `strategy.get.ts`'s 7-day fueling matrix and `getUpcomingFuelingWindows`' lookahead both do -
   * turns those into N redundant queries for values that do not vary across the range.
   *
   * This follows the same single-pass convention `getWaveRange` and `getMetabolicStatesForRange`
   * already use: the shared per-user context (timezone/settings/weight) and the full range's
   * workouts/nutrition are fetched ONCE, then one day-by-day loop builds each day's plan from the
   * already-fetched data via the same `buildFuelingPlanFromContexts` helper
   * `calculateFuelingPlanForDate` uses - so the two can never disagree on a given day (proven in
   * nutritionPlanService.test.ts).
   *
   * `startDate`/`endDate` are treated as UTC-midnight calendar dates (the same convention
   * `getWaveRange`/`getMetabolicStatesForRange` use), inclusive on both ends.
   *
   * Like `calculateFuelingPlanForDate`, completed workouts are assigned to the user's local calendar
   * day, while date-only planned workouts are assigned by their UTC date.
   *
   * Returns a `Map` keyed by `yyyy-MM-dd`, one entry per day in the range, in the same
   * `{ success, skipped, reason, plan }` shape `calculateFuelingPlanForDate` returns for a single
   * day.
   *
   * `strategy.get.ts` is the only current caller (its Owned Paths), but nothing here is specific to
   * it - `getUpcomingFuelingWindows`'s per-day loop and the `active-feed` endpoint could adopt this
   * the same way without further changes to this function.
   */
  async calculateFuelingPlansForRange(
    userId: string,
    startDate: Date,
    endDate: Date,
    options: {
      persist?: boolean
      preloaded?: PreloadedMetabolicRangeData
      /** The days (`yyyy-MM-dd`) to store. The others only count for carb loading. */
      onlyDays?: Set<string>
    } = {}
  ): Promise<Map<string, { success: boolean; skipped: boolean; reason?: string; plan: any }>> {
    const persist = options.persist ?? true
    const calculate = () =>
      this.calculateRangeFuelingPlans(
        userId,
        startDate,
        endDate,
        persist,
        options.preloaded,
        options.onlyDays
      )
    return persist ? withFuelingPlanLock(userId, calculate) : calculate()
  },

  /** The work of `calculateFuelingPlansForRange`, which holds the lock for plans that are stored. */
  async calculateRangeFuelingPlans(
    userId: string,
    startDate: Date,
    endDate: Date,
    persist: boolean,
    preloaded?: PreloadedMetabolicRangeData,
    onlyDays?: Set<string>
  ): Promise<Map<string, { success: boolean; skipped: boolean; reason?: string; plan: any }>> {
    const now = new Date()

    const dayCursorStart = new Date(startDate)
    dayCursorStart.setUTCHours(0, 0, 0, 0)
    const dayCursorEnd = new Date(endDate)
    dayCursorEnd.setUTCHours(0, 0, 0, 0)

    const rangeStart = new Date(dayCursorStart)
    const rangeEnd = new Date(dayCursorEnd)
    rangeEnd.setUTCHours(23, 59, 59, 999)

    const readNutrition = () =>
      nutritionRepository.getForUser(userId, {
        startDate: rangeStart,
        endDate: rangeEnd,
        select: METABOLIC_NUTRITION_SELECT
      })
    // Before everything else, so that a save notices whatever was calculated since
    const nutritionToReplace = persist ? await readNutrition() : undefined

    // --- 1. Shared per-user context, fetched ONCE for the whole range ---
    const [settings, timezone, user] = await Promise.all([
      preloaded?.settings !== undefined
        ? Promise.resolve(preloaded.settings)
        : getUserNutritionSettings(userId),
      preloaded?.timezone !== undefined
        ? Promise.resolve(preloaded.timezone)
        : getUserTimezone(userId),
      preloaded?.user !== undefined
        ? Promise.resolve(preloaded.user)
        : prisma.user.findUnique({
            where: { id: userId },
            select: METABOLIC_USER_SELECT
          })
    ])
    const weightKg =
      preloaded?.weightKg !== undefined ? preloaded.weightKg : await resolveWeightKg(userId, user)
    const profile = this.buildFuelingProfile(
      settings,
      weightKg,
      user?.ftp || 0,
      user?.sportSettings
    )

    const localRangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(dayCursorStart))
    const localRangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(dayCursorEnd))
    // The big days after the range can move carbohydrate into it
    const lastDate = addDays(dayCursorEnd, CARB_LOADING_DAYS)

    // --- 2. Workouts + existing nutrition + severe symptom events for the FULL range, fetched ONCE ---
    const [rawPlannedWorkouts, completedWorkouts, existingNutritionRows, severeEvents, races] =
      await Promise.all([
        preloaded?.plannedWorkouts !== undefined
          ? Promise.resolve(preloaded.plannedWorkouts)
          : prisma.plannedWorkout.findMany({
              where: {
                userId,
                date: { gte: rangeStart, lte: addDays(rangeEnd, CARB_LOADING_DAYS) },
                completionStatus: { not: 'SKIPPED' },
                completedWorkouts: { none: { isDuplicate: false } }
              },
              orderBy: { date: 'asc' },
              select: METABOLIC_PLANNED_SELECT
            }),
        preloaded?.workouts !== undefined
          ? Promise.resolve(
              preloaded.workouts.filter((w: any) => {
                const d = new Date(w.date)
                return d >= localRangeStart && d <= localRangeEnd
              })
            )
          : prisma.workout.findMany({
              where: {
                userId,
                isDuplicate: false,
                date: {
                  gte: localRangeStart,
                  lte: getEndOfLocalDateUTC(timezone, formatDateUTC(lastDate))
                }
              },
              orderBy: { date: 'asc' },
              select: METABOLIC_WORKOUT_SELECT
            }),
        nutritionToReplace ??
          preloaded?.nutrition?.filter((n: any) => {
            const d = new Date(n.date)
            return d >= rangeStart && d <= rangeEnd
          }) ??
          readNutrition(),
        this.fetchSevereSymptomEventsForRange(userId, dayCursorStart, lastDate, timezone),
        loadRaceSessions(userId, dayCursorStart, lastDate, timezone)
      ])

    const plannedWorkouts =
      preloaded?.plannedWorkouts !== undefined
        ? withoutLinkedSessions(rawPlannedWorkouts, preloaded.workouts ?? completedWorkouts).filter(
            (w: any) => {
              const d = new Date(w.date)
              return d >= rangeStart && d <= rangeEnd && w.completionStatus !== 'SKIPPED'
            }
          )
        : rawPlannedWorkouts

    const completedByDate = groupByKey(markRaces(completedWorkouts as any[], races), (w) =>
      getTimestampDateKey(w.date, timezone)
    )
    const plannedByDate = withoutMissedSessions(
      groupByKey([...markRaces(plannedWorkouts as any[], races), ...races], (w) =>
        formatDateUTC(w.date)
      ),
      completedByDate,
      getUserLocalDate(timezone, now)
    )

    const dayPlans = new Map<string, any>()
    // Workouts given by the caller stop at the end of its range
    const isPreloaded =
      preloaded?.plannedWorkouts !== undefined || preloaded?.workouts !== undefined
    const loadCarbsAhead = this.createCarbLoader(
      userId,
      { settings, timezone, weightKg, ftp: user?.ftp || 0, sportSettings: user?.sportSettings },
      dayCursorEnd,
      now,
      isPreloaded ? undefined : { completedByDate, plannedByDate, severeEvents },
      dayPlans
    )

    const nutritionByDate = new Map<string, any>()
    existingNutritionRows.forEach((n: any) => nutritionByDate.set(formatDateUTC(n.date), n))

    // --- 3. Single-pass per-day loop over the already-fetched data ---
    const results = new Map<
      string,
      { success: boolean; skipped: boolean; reason?: string; plan: any }
    >()

    const daysDiff = Math.round(
      (dayCursorEnd.getTime() - dayCursorStart.getTime()) / (1000 * 60 * 60 * 24)
    )

    // Every day is planned on its own first, since the days before a big one take its surplus
    for (let i = 0; i <= daysDiff; i++) {
      const date = new Date(dayCursorStart)
      date.setUTCDate(dayCursorStart.getUTCDate() + i)
      const dateKey = formatDateUTC(date)

      const existingNutrition = nutritionByDate.get(dateKey)
      if ((persist && existingNutrition?.isManualLock) || hasLockedPlan(existingNutrition)) {
        results.set(dateKey, {
          success: true,
          skipped: true,
          reason: 'MANUAL_LOCK',
          plan: withLockedTargets(existingNutrition.fuelingPlan as any, existingNutrition)
        })
        continue
      }

      const dayCompleted = completedByDate.get(dateKey) || []
      const dayPlanned = plannedByDate.get(dateKey) || []

      // Resolve symptom-based overrides in memory from the prefetched severe-event range.
      const override = await this.getDayFuelingOverride(userId, date, timezone, now, severeEvents)
      const contexts = this.resolveDayWorkoutContexts(dayCompleted, dayPlanned, timezone)
      const mealSlots = this.resolveDayMealSlots(settings, date, timezone)

      dayPlans.set(
        dateKey,
        this.buildFuelingPlanFromContexts(
          profile,
          contexts,
          date,
          mealSlots,
          override,
          timezone,
          existingNutrition
        )
      )
    }

    for (const [dateKey, dayPlan] of [...dayPlans]) {
      if (onlyDays && !onlyDays.has(dateKey)) continue
      const date = new Date(`${dateKey}T00:00:00Z`)
      const finalPlan = nutritionByDate.get(dateKey)?.isManualLock
        ? dayPlan
        : await loadCarbsAhead(date, dayPlan)

      if (persist) {
        const read = nutritionByDate.get(dateKey) ?? null
        if (!(await this.saveFuelingPlan(userId, date, finalPlan, read))) {
          results.set(dateKey, await this.calculateDayFuelingPlan(userId, date, persist))
          continue
        }
      }

      results.set(dateKey, { success: true, skipped: false, plan: finalPlan })
    }

    return results
  },

  /**
   * Fetches and synthesizes future fueling targets for the next few days.
   *
   * Windows, baseline slots, per-sitting caps and carb loading all come from the shared day plans;
   * this method only adds the hydration debt carried in from yesterday.
   */
  async getUpcomingFuelingWindows(userId: string, daysAhead: number = 7) {
    const [timezone, settings, user] = await Promise.all([
      getUserTimezone(userId),
      getUserNutritionSettings(userId),
      prisma.user.findUnique({
        where: { id: userId },
        select: METABOLIC_USER_SELECT
      })
    ])
    const today = getUserLocalDate(timezone)
    const weightKg = await resolveWeightKg(userId, user)

    const weight = weightKg
    const now = Date.now()
    const isOver = (window: any) => new Date(window.endTime).getTime() <= now

    const endDate = new Date(today)
    endDate.setUTCDate(today.getUTCDate() + Math.max(0, daysAhead - 1))

    // A window around midnight is planned with the day before or after the one it is eaten on.
    const readStart = addDays(today, -1)
    const readEnd = addDays(endDate, 1)

    const sharedPreloaded: PreloadedMetabolicRangeData = {
      timezone,
      settings,
      user,
      weightKg
    }

    const [{ currentHydrationDebtMl }, rangePlans, planRecords] = await Promise.all([
      this.getWaveRange(
        userId,
        new Date(today.getTime() - 24 * 60 * 60 * 1000),
        today,
        sharedPreloaded
      ),
      daysAhead > 0
        ? this.calculateFuelingPlansForRange(userId, readStart, readEnd, {
            persist: false,
            preloaded: sharedPreloaded
          })
        : Promise.resolve(new Map()),
      daysAhead > 0
        ? prisma.nutritionPlan.findMany({
            where: {
              userId,
              startDate: { lte: readEnd },
              endDate: { gte: readStart }
            },
            include: { meals: true }
          })
        : Promise.resolve([])
    ])
    const hydrationDebt = Math.round(currentHydrationDebtMl)

    const days: any[] = []
    let markMeal: Awaited<ReturnType<typeof loadMealMarker>> | undefined

    // Pass 1: Build daily entries from the batched range plans and nutrition plans
    for (let date = readStart; daysAhead > 0 && date <= readEnd; date = addDays(date, 1)) {
      const dateStr = formatDateUTC(date)

      const dayPlan = rangePlans.get(dateStr)
      const planRecord = planRecords.find((p) => p.startDate <= date && p.endDate >= date) ?? null

      const plan = dayPlan?.plan as any
      const windows = [...(plan?.windows || [])]
      if (planRecord?.meals.length) markMeal ??= await loadMealMarker(userId)

      // Inject locked meals into windows
      const windowsWithLocks = windows.map((w: any) => {
        const lockedMeal = planRecord?.meals.find(
          (pm) =>
            this.isActivePlanMeal(pm) &&
            this.matchPlanMealToWindow(pm, w, timezone, windows) &&
            pm.date.toISOString().split('T')[0] === date.toISOString().split('T')[0]
        )
        return {
          ...w,
          planMealId: lockedMeal?.id || null,
          planMealStatus: lockedMeal?.status || null,
          lockedMeal: lockedMeal?.mealJson ? markMeal!(lockedMeal.mealJson) : null,
          isLocked: !!lockedMeal
        }
      })

      days.push({
        date,
        dateKey: dateStr,
        windows: windowsWithLocks
      })
    }

    // Pass 2: Flatten, then apply hydration debt
    const allWindows = days
      .flatMap((d) =>
        d.windows.map((w: any) => ({
          ...w,
          dateKey: d.dateKey,
          eatingDateKey: eatingDateKey(
            w.type,
            w.startTime,
            d.dateKey,
            timezone,
            windowWorkoutIds(w)
          )
        }))
      )
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())

    // Yesterday is listed, with all its windows, only while one of them is still open.
    const todayKey = formatDateUTC(today)
    const yesterdayKey = formatDateUTC(readStart)
    const isYesterdayOpen = allWindows.some((w) => w.eatingDateKey === yesterdayKey && !isOver(w))
    const firstKey = isYesterdayOpen ? yesterdayKey : todayKey
    const lastKey = formatDateUTC(endDate)
    const allWindowsSorted = allWindows.filter(
      (w) => w.eatingDateKey >= firstKey && w.eatingDateKey <= lastKey
    )

    if (hydrationDebt > 0) {
      let remainingDebt = hydrationDebt
      let nudgesApplied = 0
      for (const window of allWindowsSorted) {
        if (remainingDebt <= 0) break
        if (window.type === 'INTRA_WORKOUT' || isOver(window)) continue

        const addFluid = Math.min(MEAL_LINKED_WATER_ML + 100, remainingDebt)
        window.targetFluid = Math.max(0, (window.targetFluid || 0) + addFluid)
        remainingDebt -= addFluid

        if (hydrationDebt >= HYDRATION_DEBT_NUDGE_THRESHOLD_ML && nudgesApplied < 2) {
          window.advice =
            'High fluid debt detected. Add 500ml of water to your next two meals to normalize.'
          nudgesApplied += 1
        }
      }
    }

    return allWindowsSorted.map((w) => {
      const label = w.label || this.buildWindowLabel(w, timezone)
      const mealName =
        typeof w.slotName === 'string' && w.slotName.trim()
          ? w.slotName.trim()
          : this.getMealSlotName(new Date(w.startTime), timezone)

      // Contextual Advice
      let advice = w.advice || w.description
      if (w.type === 'INTRA_WORKOUT')
        advice = 'Direct performance fueling; focus on rapid absorption.'
      else if (!w.advice && (w.type === 'DAILY_BASE' || w.type === 'TRANSITION')) {
        advice =
          w.targetCarbs > weight * 1.5
            ? `Strategic carb-load: High-carb ${mealName.toLowerCase()} to build glycogen reserves.`
            : `Balanced ${mealName.toLowerCase()} to maintain base energy.`
      }

      return {
        ...w,
        label,
        advice,
        isSynthetic: true
      }
    })
  },

  /**
   * Identifies the human meal slot name based on time of day.
   */
  getMealSlotName(date: Date, timezone: string): string {
    const hour = parseInt(formatUserTime(date, timezone, 'H'))
    if (hour >= 5 && hour < 11) return 'Breakfast'
    if (hour >= 11 && hour < 16) return 'Lunch'
    if (hour >= 17 && hour < 22) return 'Dinner'
    return 'Snack'
  },

  /**
   * Efficiently computes metabolic states for a date range in a single pass.
   * Avoids N+1 queries by fetching all data upfront (or reusing caller-preloaded data) and matches
   * `getWaveRange`'s CW-76 finalized-past-day and unlogged-day carry-forward policy.
   */
  async getMetabolicStatesForRange(
    userId: string,
    startDate: Date,
    endDate: Date,
    preloaded?: PreloadedMetabolicRangeData
  ) {
    const [timezone, settings, user] = await Promise.all([
      preloaded?.timezone !== undefined
        ? Promise.resolve(preloaded.timezone)
        : getUserTimezone(userId),
      preloaded?.settings !== undefined
        ? Promise.resolve(preloaded.settings)
        : getUserNutritionSettings(userId),
      preloaded?.user !== undefined
        ? Promise.resolve(preloaded.user)
        : prisma.user.findUnique({
            where: { id: userId },
            select: METABOLIC_USER_SELECT
          })
    ])

    const weightKg =
      preloaded?.weightKg !== undefined ? preloaded.weightKg : await resolveWeightKg(userId, user)

    const athlete = {
      settings,
      timezone,
      weightKg,
      ftp: user?.ftp || 0,
      sportSettings: user?.sportSettings
    }
    const now = new Date()
    const today = getUserLocalDate(timezone)
    const todayKey = formatDateUTC(today)

    const rangeStart = getStartOfLocalDateUTC(timezone, formatDateUTC(startDate))
    const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(endDate))

    const preloadedStartWindow = await this.preloadMetabolicStateWindow(
      userId,
      startDate,
      athlete,
      now
    )

    const [
      initialDayState,
      carryOverInitial,
      allNutrition,
      allWorkouts,
      allPlanned,
      severeEvents,
      races
    ] = await Promise.all([
      this.getMetabolicStateForDate(userId, startDate, 0, preloadedStartWindow),
      this.getCarryOverInto(userId, startDate, athlete, now, preloadedStartWindow),
      preloaded?.nutrition !== undefined
        ? Promise.resolve(preloaded.nutrition)
        : nutritionRepository.getForUser(userId, {
            startDate,
            endDate,
            select: METABOLIC_NUTRITION_SELECT
          }),
      preloaded?.workouts !== undefined
        ? Promise.resolve(preloaded.workouts)
        : workoutRepository.getForUser(userId, {
            startDate: rangeStart,
            endDate: rangeEnd,
            includeDuplicates: false,
            select: METABOLIC_WORKOUT_SELECT
          }),
      preloaded?.plannedWorkouts !== undefined
        ? Promise.resolve(
            withoutLinkedSessions(preloaded.plannedWorkouts, preloaded.workouts ?? [])
          )
        : plannedWorkoutRepository.list(userId, {
            startDate,
            endDate,
            select: METABOLIC_PLANNED_SELECT
          }),
      this.fetchSevereSymptomEventsForRange(userId, startDate, endDate, timezone),
      loadRaceSessions(userId, startDate, endDate, timezone)
    ])

    // Map data for fast lookup
    const nutritionMap = new Map()
    allNutrition.forEach((n) => nutritionMap.set(n.date.toISOString().split('T')[0] as string, n))

    const workoutsByDate = new Map<string, any[]>()

    // Helper to group by local date
    const addWorkout = (w: any, key: string) => {
      if (!workoutsByDate.has(key)) workoutsByDate.set(key, [])
      workoutsByDate.get(key)!.push(w)
    }

    // CW-84: Workout.date is a real timestamp, so it must be bucketed by the user's local
    // calendar day (not the UTC date) to line up with the day-by-day simulation below.
    markRaces(allWorkouts, races).forEach((w) => addWorkout(w, getDateKey(w.date, timezone)))
    // CW-76: match `getWaveRange` — skip planned-but-uncompleted ghost sessions on past days.
    for (const [key, planned] of groupByKey(
      [...markRaces(allPlanned as any[], races), ...races],
      (p) => formatDateUTC(p.date)
    )) {
      const recorded = workoutsByDate.get(key) || []
      unrecordedSessions(recorded, planned)
        .filter((p) => key >= todayKey || isMarkedDone(p))
        .forEach((p) => addWorkout(p, key))
    }

    // 3. Single-pass simulation through the range
    const statesByDate = new Map<string, { startingGlycogen: number; startingFluid: number }>()
    const loadCarbsAhead = this.createCarbLoader(userId, athlete, endDate, now)
    const readSavedMeals = createSavedMealReader(userId, startDate, endDate)
    let currentGlycogen = initialDayState.startingGlycogen
    let currentFluid = initialDayState.startingFluid
    let carryOver = carryOverInitial

    const daysDiff = Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24))
    for (let i = 0; i <= daysDiff; i++) {
      const date = new Date(startDate)
      date.setUTCDate(startDate.getUTCDate() + i)
      const dateKey = date.toISOString().split('T')[0] as string

      statesByDate.set(dateKey, {
        startingGlycogen: currentGlycogen,
        startingFluid: currentFluid
      })

      // Simulate the day to get the STARTING state for the next day
      const dayNutrition = nutritionMap.get(dateKey)
      const dayWorkouts = workoutsByDate.get(dateKey) || []
      const isOpenDay = dateKey >= todayKey

      const day = simulateEnergyDay(
        await this.buildSimulationRecord(
          userId,
          date,
          dayNutrition,
          dayWorkouts,
          athlete,
          isOpenDay,
          now,
          severeEvents,
          loadCarbsAhead,
          readSavedMeals
        ),
        dayWorkouts,
        { ...settings, weight: weightKg }, // Inject converted weight
        timezone,
        undefined,
        {
          startingGlycogenPercentage: currentGlycogen,
          startingFluidDeficit: currentFluid,
          carryOver,
          now
        }
      )
      const { points } = day
      carryOver = day.carryOver

      const lastPoint = points[points.length - 1]
      currentGlycogen = glycogenAfter(
        { record: dayNutrition, isOpen: isOpenDay },
        lastPoint?.level,
        settings
      )
      currentFluid = Math.max(0, lastPoint?.fluidDeficit ?? 0)
    }

    return statesByDate
  },

  /**
   * `date` is the athlete's local calendar day as UTC midnight, like `PlannedWorkout.date`.
   */
  async checkCriticalAlerts(userId: string, startingGlycogen: number, date: Date) {
    const dateKey = date.toISOString().split('T')[0] as string

    // Only alert when glycogen is critically low before a hard morning session.
    if (!Number.isFinite(startingGlycogen) || startingGlycogen >= 20) return

    const planned = await plannedWorkoutRepository.list(userId, {
      startDate: date,
      endDate: date,
      select: METABOLIC_PLANNED_SELECT
    })

    const timezone = await getUserTimezone(userId)
    const localNow = formatUserTime(new Date(), timezone)

    // `startTime` is the athlete's local "HH:mm". A session without one (weekly plan) is simulated
    // at the default mid-morning hour, so it counts as a morning session.
    const defaultStartTime = `${DEFAULT_WORKOUT_START_HOUR}:00`
    // Today's session that has passed is no alert.
    const isToday = dateKey === getUserLocalDate(timezone).toISOString().split('T')[0]
    const needsFuel = (
      workout: Pick<
        PlannedWorkout,
        | 'type'
        | 'category'
        | 'completed'
        | 'completionStatus'
        | 'startTime'
        | 'workIntensity'
        | 'durationSec'
      > & { completedWorkouts?: unknown[] }
    ) =>
      isExercise(workout) &&
      !isMarkedDone(workout) &&
      !workout.completedWorkouts?.length &&
      workout.completionStatus !== 'SKIPPED' &&
      (!workout.startTime || Number(workout.startTime.split(':')[0]) < 10) &&
      (!isToday || (workout.startTime || defaultStartTime).padStart(5, '0') > localNow) &&
      (workout.workIntensity ?? 0) >= 0.85 &&
      (workout.durationSec ?? 0) >= 45 * 60
    const morningHardWorkout = planned.find(needsFuel)

    if (!morningHardWorkout) return

    const nutrition = await nutritionRepository.getByDate(userId, date)
    // The notification is read later, so it names the day. The app translates these texts and
    // formats the date, see shared/server-messages.ts.
    const weekday = formatDateUTC(date, 'EEEE')
    const describe = ({ title, startTime }: Pick<PlannedWorkout, 'title' | 'startTime'>) =>
      startTime
        ? `Your estimated fuel stores are very low for "${title}" on ${weekday} (${dateKey}) at ${startTime}. Eat carbohydrates before you start.`
        : `Your estimated fuel stores are very low for "${title}" on ${weekday} (${dateKey}). Eat carbohydrates before you start.`

    // One alert per athlete and day, and one per workout if it is moved. The lock makes overlapping
    // runs take turns, so the check and the insert cannot interleave.
    // The log entry and the notification are saved together, so a failed run can be repeated.
    const notification = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fueling-alert:${userId}:${dateKey}`}))`

      const alreadyLogged = await tx.auditLog.findFirst({
        where: {
          userId,
          action: 'CRITICAL_FUELING_ALERT',
          OR: [
            { metadata: { path: ['date'], equals: dateKey } },
            { metadata: { path: ['workoutId'], equals: morningHardWorkout.id } }
          ]
        }
      })
      if (alreadyLogged) return null

      // It may have been skipped, moved or changed since it was read.
      const current = await tx.plannedWorkout.findFirst({
        where: { id: morningHardWorkout.id, userId, date },
        select: {
          title: true,
          type: true,
          category: true,
          startTime: true,
          completed: true,
          completionStatus: true,
          completedWorkouts: METABOLIC_PLANNED_SELECT.completedWorkouts,
          workIntensity: true,
          durationSec: true
        }
      })
      if (!current || !needsFuel(current)) return null

      await tx.auditLog.create({
        data: {
          userId,
          action: 'CRITICAL_FUELING_ALERT',
          resourceType: 'Nutrition',
          resourceId: nutrition?.id ?? null,
          metadata: {
            date: dateKey,
            startingGlycogen,
            workoutId: morningHardWorkout.id,
            workoutTitle: current.title
          }
        }
      })
      return insertUserNotification(
        userId,
        {
          title: 'Low fuel before a hard session',
          message: describe(current),
          icon: 'i-ph-fork-knife-bold',
          link: `/nutrition/${dateKey}`
        },
        tx
      )
    })
    if (notification) await pushUserNotification(notification)
  },

  /**
   * Simulates the impact of a potential meal on the energy timeline.
   */
  async simulateMealImpact(
    userId: string,
    date: Date,
    meal: {
      totalCarbs: number
      totalKcal: number
      profile: any
      time: Date
    }
  ) {
    const state = await this.getMetabolicStateForDate(userId, date)
    const isOpenDay = date >= getUserLocalDate(await getUserTimezone(userId))
    const { points } = await this.simulateDayCore(
      userId,
      date,
      state.startingGlycogen,
      state.startingFluid,
      { includePlannedWorkouts: isOpenDay, projectPlan: isOpenDay },
      new Date(),
      meal
    )

    return points
  },

  /**
   * Fetches full nutrition data for a single day including fueling plan and targets.
   */
  async getNutritionDay(userId: string, dateStr: string) {
    const date = new Date(dateStr)
    const timezone = await getUserTimezone(userId)
    const settings = await getUserNutritionSettings(userId)

    const [nutrition, planResult] = await Promise.all([
      nutritionRepository.getByDate(userId, date),
      this.calculateFuelingPlanForDate(userId, date, { persist: false })
    ])

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { weight: true, weightSourceMode: true }
    })

    const weightKg = await resolveWeightKg(userId, user)

    const plan = planResult.plan as unknown as NutritionPlanSummary

    return {
      nutrition,
      fuelingPlan: plan,
      targets: {
        carbs: plan?.dailyTotals?.carbs || 0,
        protein: plan?.dailyTotals?.protein || 0,
        fat: plan?.dailyTotals?.fat || 0,
        calories: plan?.dailyTotals?.calories || 0
      }
    }
  }
}

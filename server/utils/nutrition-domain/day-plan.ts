import { getCanonicalActivityType } from '../../../app/utils/activity-types'
import { DEFAULT_SWEAT_RATE_LPH, raceFueling } from '../../../shared/race-plan'
import { sportFamily } from '../../../shared/sport-family'
import { slugifySlot } from '../../../shared/window-keys'
import { hasNoDuration } from '../planned-workout-kind'
import { extractWorkoutTemperatureC, getEstimatedSweatRateLph } from '../nutrition/sweat-rate'
import { namesExcludedFood } from '../nutrition/dietary-constraints'
import { calculateDailyCalorieBreakdown, calculateMacroTargetCalories } from './energy'
import { DEFAULT_WORKOUT_INTENSITY } from './workout'
import type {
  FuelingProfile,
  FuelStateRule,
  SerializedFuelingPlan,
  SerializedFuelingWindow
} from './types'

/**
 * Day-level fueling window builder.
 *
 * Replaces the previous per-workout strategy calls, which generated a PRE/INTRA/POST triplet for
 * every workout in isolation. On a day with several sessions that produced deeply overlapping
 * windows (five identical "Pre-Workout" cards for three sessions) and window targets that never
 * reconciled against the daily macro targets.
 *
 * The builder instead:
 *   1. clusters workouts into session blocks (gaps shorter than SESSION_MERGE_GAP_MIN),
 *   2. emits one PRE per block, one INTRA per fuelled workout, one POST per block,
 *   3. fills the rest of the day with DAILY_BASE slots from the user's meal pattern,
 *   4. reconciles every macro so the windows sum to the daily target.
 */

/** Two sessions closer than this share a single PRE and POST window. */
export const SESSION_MERGE_GAP_MIN = 45

/** Hard physiological ceiling for carbohydrate in a single sitting (g/kg). */
export const MEAL_CARB_CAP_PER_KG = 2.0

/**
 * Ceiling for a daily carbohydrate target raised by the scaling factor (g/kg), the top of what is
 * recommended for loading.
 */
export const MAX_SCALED_DAILY_CARBS_PER_KG = 12

/** Highest in-session carbohydrate rate the plan ever asks for (g/h). */
const MAX_INTRA_CARBS_PER_HOUR = 90

/** Ceiling for protein in a single sitting (g/kg) - above this, absorption is the limit. */
export const MEAL_PROTEIN_CAP_PER_KG = 0.6

/** Most protein (g/kg) in one meal where the day has too few meals to stay under the ceiling. */
const MAX_MEAL_PROTEIN_PER_KG = 1

/** Most fat (g/kg) moved into the meal after a session on a day without other meals. */
const POST_FAT_CAP_PER_KG = 0.5

/** Intensity values outside this band are treated as bad data and clamped. */
export const MIN_PLAUSIBLE_INTENSITY = 0.3
export const MAX_PLAUSIBLE_INTENSITY = 1.3

/** Least share of the day's energy that fat keeps when an athlete eats less to lose weight. */
const MIN_FAT_ENERGY_SHARE = 0.2

/** What a day asks for in fluid (ml) and sodium (mg) besides what is taken during training. */
const DAILY_BASE_FLUID_ML = 2000
const DAILY_BASE_SODIUM_MG = 1000

export type SportFuelingClass = 'ENDURANCE' | 'RESISTANCE' | 'LOW_INTENSITY'

const RESISTANCE_TYPES = new Set([
  'gym',
  'weighttraining',
  'weight training',
  'strength',
  'crossfit'
])
const LOW_INTENSITY_TYPES = new Set([
  'walk',
  'yoga',
  'hike',
  'active recovery',
  'stretching',
  'mobility'
])

export interface DayWorkoutInput {
  id: string
  /** Set on a completed workout that fulfilled a planned one. */
  plannedWorkoutId?: string | null
  title: string
  durationSec: number
  type?: string | null
  category?: string | null
  source?: string | null
  startTime?: Date | null
  date: Date
  intensityFactor?: number | null
  workIntensity?: number | null
  intensity?: number | null
  tss?: number | null
  calories?: number | null
  kilojoules?: number | null
  manuallyEditedFields?: string[] | null
  strategyOverride?: string
  /** A race of the athlete, whose drinks stay within the limits of its race plan. */
  isRace?: boolean
  /** Of the whole race, when this session is only a part of it, as one leg of a triathlon. */
  raceDurationSec?: number
  avgTemp?: number | null
  rawJson?: any
}

export interface MealSlotInput {
  name: string
  /** Absolute time of the slot on the plan day, already resolved in the user's timezone. */
  at: Date
}

export interface DayPlanOptions {
  /** UTC start of the plan day, used to place workouts that have no start time. */
  date: Date
  mealSlots?: MealSlotInput[]
  /** Applied to every carb target (symptom-driven remediation). */
  carbAdjustment?: number
  /** Overrides each workout's own strategy (rescue protocols). */
  strategyOverride?: string
  /** Targets the athlete set by hand (g), which the windows then add up to. */
  dailyTargets?: { carbs?: number | null; protein?: number | null; fat?: number | null }
  /**
   * When true (the default) the windows are made to sum exactly to the daily macro targets.
   * Single-workout views turn this off so the windows keep their physiological targets instead of
   * absorbing the whole day's budget.
   */
  reconcile?: boolean
}

interface NormalizedWorkout extends DayWorkoutInput {
  start: Date
  end: Date
  durationHours: number
  normalizedIntensity: number
  sportClass: SportFuelingClass
}

interface SessionBlock {
  workouts: NormalizedWorkout[]
  start: Date
  end: Date
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function getSportFuelingClass(type?: string | null): SportFuelingClass {
  // Providers spell one sport in several ways, such as `Walking` for `Walk`.
  const normalized = getCanonicalActivityType(String(type || '').trim()).toLowerCase()
  if (RESISTANCE_TYPES.has(normalized)) return 'RESISTANCE'
  if (LOW_INTENSITY_TYPES.has(normalized)) return 'LOW_INTENSITY'
  return 'ENDURANCE'
}

/**
 * Resolves a usable intensity factor, guarding against the implausible values that arrive from
 * third-party strength/running imports (an 8 minute session tagged 31 TSS implies IF ~1.5).
 */
export function normalizeIntensity(workout: DayWorkoutInput): number {
  const raw = workout.intensityFactor ?? workout.workIntensity ?? workout.intensity

  let intensity = Number(raw)
  if (!Number.isFinite(intensity) || intensity <= 0) intensity = DEFAULT_WORKOUT_INTENSITY

  // TSS implies IF: TSS = duration_h * IF^2 * 100. When the declared intensity disagrees wildly
  // with the TSS-implied one on a very short session, trust neither and fall back to a moderate
  // default rather than letting the outlier drive the whole day.
  const durationHours = (workout.durationSec || 0) / 3600
  const tss = Number(workout.tss || 0)
  if (durationHours > 0 && tss > 0) {
    const impliedIntensity = Math.sqrt(tss / (durationHours * 100))
    if (impliedIntensity > MAX_PLAUSIBLE_INTENSITY && intensity > MAX_PLAUSIBLE_INTENSITY) {
      intensity = 0.75
    }
  }

  return clamp(intensity, MIN_PLAUSIBLE_INTENSITY, MAX_PLAUSIBLE_INTENSITY)
}

function resolveWorkoutStart(workout: DayWorkoutInput, dayStart: Date): Date {
  if (workout.startTime instanceof Date && !Number.isNaN(workout.startTime.getTime())) {
    return workout.startTime
  }
  const fromDate = workout.date instanceof Date ? workout.date : new Date(workout.date)
  if (!Number.isNaN(fromDate.getTime())) {
    const hasTime =
      fromDate.getUTCHours() !== 0 ||
      fromDate.getUTCMinutes() !== 0 ||
      fromDate.getUTCSeconds() !== 0
    if (hasTime) return fromDate
  }
  // No usable time: default to mid-morning on the plan day.
  return new Date(dayStart.getTime() + 10 * 60 * 60 * 1000)
}

function normalizeWorkouts(workouts: DayWorkoutInput[], dayStart: Date): NormalizedWorkout[] {
  return workouts
    .filter((w) => w && !hasNoDuration(w) && (w.durationSec || 0) > 0)
    .map((w) => {
      const start = resolveWorkoutStart(w, dayStart)
      const durationHours = (w.durationSec || 0) / 3600
      return {
        ...w,
        start,
        end: new Date(start.getTime() + (w.durationSec || 0) * 1000),
        durationHours,
        normalizedIntensity: normalizeIntensity(w),
        sportClass: getSportFuelingClass(w.type)
      }
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime())
}

/** Workout ids a window serves, including the planned session a completed workout fulfilled. */
function sessionIds(workouts: NormalizedWorkout[]) {
  return workouts.flatMap((w) => [w.id, w.plannedWorkoutId]).filter(Boolean) as string[]
}

/**
 * Groups workouts whose gap is small enough that a single pre-workout meal and a single recovery
 * meal serve all of them. A brick session or a run followed by a gym session is one eating event,
 * not two.
 */
export function clusterIntoSessionBlocks(workouts: NormalizedWorkout[]): SessionBlock[] {
  const blocks: SessionBlock[] = []

  for (const workout of workouts) {
    const current = blocks[blocks.length - 1]
    const gapMin = current ? (workout.start.getTime() - current.end.getTime()) / 60000 : Infinity

    if (current && gapMin <= SESSION_MERGE_GAP_MIN) {
      current.workouts.push(workout)
      current.end = new Date(Math.max(current.end.getTime(), workout.end.getTime()))
      continue
    }

    blocks.push({ workouts: [workout], start: workout.start, end: workout.end })
  }

  return blocks
}

/**
 * Picks the day's fuel state from the whole day's training rather than the single hardest effort.
 * Intensity is weighted by duration, and long days are promoted on volume alone.
 */
export function resolveDayFuelState(
  profile: FuelingProfile,
  workouts: NormalizedWorkout[]
): { state: number; carbRange: { min: number; max: number }; rule?: FuelStateRule } {
  const carbRanges = {
    1: { min: profile.fuelState1Min ?? 2.5, max: profile.fuelState1Max ?? 4.0 },
    2: { min: profile.fuelState2Min ?? 4.5, max: profile.fuelState2Max ?? 6.5 },
    3: { min: profile.fuelState3Min ?? 7.0, max: profile.fuelState3Max ?? 10.0 }
  }

  const totalHours = workouts.reduce((sum, w) => sum + w.durationHours, 0)
  if (totalHours <= 0) {
    return { state: 1, carbRange: carbRanges[1] }
  }

  // Resistance and low-intensity work carries less glycogen cost per minute than the same
  // duration of endurance work, so it contributes at a discount.
  const intensityWeight = (w: NormalizedWorkout) =>
    w.sportClass === 'ENDURANCE' ? 1 : w.sportClass === 'RESISTANCE' ? 0.7 : 0.4

  const weightedIntensity =
    workouts.reduce(
      (sum, w) => sum + w.normalizedIntensity * w.durationHours * intensityWeight(w),
      0
    ) / totalHours

  let state = 1
  if (weightedIntensity > (profile.fuelState2Trigger ?? 0.85)) state = 3
  else if (weightedIntensity > (profile.fuelState1Trigger ?? 0.7)) state = 2

  // Volume floor: a long day is a high-carb day even when it never gets intense.
  const enduranceHours = workouts
    .filter((w) => w.sportClass === 'ENDURANCE')
    .reduce((sum, w) => sum + w.durationHours, 0)
  const volumeState = enduranceHours >= 4 ? 3 : enduranceHours >= 2.5 ? 2 : 1
  const rule: FuelStateRule =
    volumeState > state
      ? { basis: 'volume', value: enduranceHours }
      : { basis: 'intensity', value: weightedIntensity }
  state = Math.max(state, volumeState)

  return { state, carbRange: carbRanges[state as 1 | 2 | 3], rule }
}

/** Everything in the athlete's settings that scales carbohydrate up or down. */
function carbDemandMultiplier(profile: FuelingProfile): number {
  return (
    (profile.fuelingSensitivity || 1.0) *
    (profile.carbScalingFactor || 1.0) *
    (1 + (profile.targetAdjustmentPercent || 0) / 100)
  )
}

function dailyCarbTarget(
  profile: FuelingProfile,
  carbRange: { min: number; max: number },
  carbAdjustment: number
): number {
  const target =
    profile.weight *
    ((carbRange.min + carbRange.max) / 2) *
    carbDemandMultiplier(profile) *
    carbAdjustment
  const unscaled = target / (profile.carbScalingFactor || 1.0)

  // The factor alone must not push a day past what can be eaten and stored.
  return target > unscaled
    ? Math.max(unscaled, Math.min(target, profile.weight * MAX_SCALED_DAILY_CARBS_PER_KG))
    : target
}

/**
 * Carbohydrate and fat of a rest day, lowered where the macros would add up to more than the energy
 * goal. Carbohydrate gives way first, down to the athlete's range for easy days. Fat only does for
 * an athlete who wants to lose weight, down to a fifth of the energy. Protein always stays.
 */
function restDayTargets(
  profile: FuelingProfile,
  carbRange: { min: number; max: number },
  carbAdjustment: number,
  protein: number
): { carbs: number; fat: number } {
  const fullCarbs = Math.round(dailyCarbTarget(profile, carbRange, carbAdjustment))
  const fullFat = dailyFatTarget(profile)
  const { totalTarget } = calculateDailyCalorieBreakdown(profile, [])
  // Eating less must still cover resting needs
  const energyGoal = Math.max(totalTarget, profile.bmr || 0)
  const weightLoss = Math.min(0, profile.targetAdjustmentPercent || 0) / 100

  const minCarbs = Math.round(profile.weight * carbRange.min * carbAdjustment * (1 + weightLoss))
  const carbRoom = energyGoal - calculateMacroTargetCalories(0, protein, fullFat)
  const carbs = Math.min(fullCarbs, Math.max(Math.floor(carbRoom / 4), minCarbs))
  if (weightLoss === 0) return { carbs, fat: fullFat }

  const fatRoom = energyGoal - calculateMacroTargetCalories(carbs, protein, 0)
  const minFat = Math.round((energyGoal * MIN_FAT_ENERGY_SHARE) / 9)
  return { carbs, fat: Math.min(fullFat, Math.max(Math.floor(fatRoom / 9), minFat)) }
}

/**
 * The day's carbohydrate target, without building the windows.
 *
 * For callers that need to reason about a day the plan has not been generated for yet - the energy
 * projection, for instance - so they do not have to fall back on the lowest fuel state's minimum.
 */
export function estimateDailyCarbTargetGrams(
  profile: FuelingProfile,
  workoutInputs: DayWorkoutInput[],
  options: { date?: Date; carbAdjustment?: number } = {}
): number {
  const dayStart = options.date ? new Date(options.date) : new Date()
  const workouts = normalizeWorkouts(workoutInputs, dayStart)
  const { carbRange } = resolveDayFuelState(profile, workouts)

  const carbAdjustment = options.carbAdjustment ?? 1

  return Math.round(
    workouts.length > 0
      ? dailyCarbTarget(profile, carbRange, carbAdjustment)
      : restDayTargets(profile, carbRange, carbAdjustment, dailyProteinTarget(profile)).carbs
  )
}

export function dailyProteinTarget(profile: FuelingProfile): number {
  return Math.round(profile.weight * (profile.baseProteinPerKg || 1.6))
}

export function dailyFatTarget(profile: FuelingProfile): number {
  return Math.round(profile.weight * (profile.baseFatPerKg || 1.0))
}

/** What the athlete's gut can take per hour. A limit of zero is a real limit. */
function intraCarbLimitPerHour(profile: FuelingProfile): number {
  return Math.min(
    MAX_INTRA_CARBS_PER_HOUR,
    Math.max(0, profile.currentCarbMax ?? MAX_INTRA_CARBS_PER_HOUR)
  )
}

/**
 * Final intra-workout carbohydrate rate. Unlike the previous implementation this is sport aware:
 * you do not drink 75g/h of maltodextrin through a gym session.
 *
 * Every adjustment is applied here, before the athlete's hourly limit, so nothing can lift the
 * rate above it afterwards.
 */
export function resolveIntraCarbsPerHour(
  profile: FuelingProfile,
  workout: NormalizedWorkout,
  strategyOverride?: string,
  carbAdjustment = 1
): number {
  if (strategyOverride === 'TRAIN_LOW') return 0

  const { durationHours, normalizedIntensity: intensity, sportClass } = workout

  let perHour: number

  if (sportClass === 'LOW_INTENSITY') {
    perHour = durationHours >= 2 ? 30 : 0
  } else if (sportClass === 'RESISTANCE') {
    // Only long resistance sessions need in-session carbohydrate at all.
    perHour = durationHours >= 1.5 ? 30 : 0
  } else if (strategyOverride === 'HIGH_CARB') {
    perHour = durationHours < 1 ? 45 : MAX_INTRA_CARBS_PER_HOUR
  } else if (durationHours < 1) {
    perHour = intensity > 0.9 ? 45 : 0
  } else if (durationHours < 2) {
    perHour = intensity > 0.8 ? 75 : 45
  } else {
    perHour = intensity > 0.8 ? 90 : 60
  }

  perHour *= carbDemandMultiplier(profile) * carbAdjustment
  if (strategyOverride === 'LOW_FIBER_LIQUID') perHour = Math.min(45, perHour)

  return Math.min(intraCarbLimitPerHour(profile), perHour)
}

/**
 * Carbohydrate during a race (g), as its race plan has it. A rescue strategy and a symptom-driven
 * reduction still lower it, nothing raises it.
 */
function raceCarbs(
  carbsTotal: number,
  hours: number,
  strategyOverride: string | undefined,
  carbAdjustment: number
) {
  if (strategyOverride === 'TRAIN_LOW') return 0
  const total = carbsTotal * Math.min(1, carbAdjustment)
  return strategyOverride === 'LOW_FIBER_LIQUID' ? Math.min(45 * hours, total) : total
}

/** Carbohydrate before a train-low session (g). */
const TRAIN_LOW_PRE_CARBS_G = 10

/** Whether the strategy sets an upper limit for the meal, not just a starting point. */
function limitsMealCarbs(strategy: string | undefined, type: 'PRE_WORKOUT' | 'POST_WORKOUT') {
  return strategy === 'LOW_FIBER_LIQUID' || (strategy === 'TRAIN_LOW' && type === 'PRE_WORKOUT')
}

/** Marks a window whose meal has to be liquid or low in fiber, for the choice of recipes. */
function rescueStrategy(strategy: string | undefined) {
  return strategy === 'LOW_FIBER_LIQUID' ? { fuelingStrategy: strategy } : {}
}

function extractSupplements(
  durationHours: number,
  intensity: number,
  dietaryConstraints: string[] = [],
  enabledSupplements?: string[]
): string[] {
  const supplements: string[] = []
  const uses = (supplement: string) => enabledSupplements?.includes(supplement) ?? true
  if (
    intensity > 0.85 &&
    uses('caffeine') &&
    !namesExcludedFood(['caffeine'], dietaryConstraints)
  ) {
    supplements.push('Caffeine (3-6mg/kg)')
  }
  if (intensity > 0.9 && durationHours < 0.5 && uses('sodium_bicarbonate')) {
    supplements.push('Sodium Bicarbonate')
  }
  // Basic advice for a long session, also for an athlete who never chose any supplements
  if (durationHours > 3) supplements.push('Electrolytes')
  return supplements
}

/**
 * The stable half of a DAILY_BASE window key.
 *
 * The canonical implementation lives in `shared/window-keys` so server and app code derive
 * identical keys; re-exported here because existing callers import it from this module.
 */
export { slugifySlot }

/**
 * Window keys for a day's meal slots, guaranteed unique.
 *
 * `NutritionPlanMeal` is unique on `(planId, date, windowType)`, so two slots that slugify to the
 * same key make a locked meal on one silently overwrite the other. Settings validation rejects
 * duplicate names going forward; this keeps existing bad data from collapsing. Repeats take an
 * ordinal suffix in the same `#n` style the workout windows use, so the first occurrence keeps the
 * bare key it has always had.
 */
export function assignSlotWindowKeys(names: string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((name) => {
    const slug = slugifySlot(name)
    const count = (seen.get(slug) || 0) + 1
    seen.set(slug, count)
    return count === 1 ? `DAILY_BASE:${slug}` : `DAILY_BASE:${slug}#${count}`
  })
}

function withKcal(window: SerializedFuelingWindow): SerializedFuelingWindow {
  return {
    ...window,
    targetKcal: calculateMacroTargetCalories(
      window.targetCarbs || 0,
      window.targetProtein || 0,
      window.targetFat || 0
    )
  }
}

/**
 * Builds the complete set of fueling windows for one day, with every macro reconciled against the
 * day's targets.
 */
export function buildDayFuelingPlan(
  profile: FuelingProfile,
  workoutInputs: DayWorkoutInput[],
  options: DayPlanOptions
): SerializedFuelingPlan {
  const dayStart = new Date(options.date)
  const notes: string[] = []
  const workouts = normalizeWorkouts(workoutInputs, dayStart)
  const carbDemand = carbDemandMultiplier(profile)
  const carbAdjustment = options.carbAdjustment ?? 1

  // Targets are whole grams, and rounding must not lift one above the cap
  const mealCarbCap = Math.floor(profile.weight * MEAL_CARB_CAP_PER_KG)
  const mealProteinCap = profile.weight * MEAL_PROTEIN_CAP_PER_KG

  // --- 1. DAILY MACRO TARGETS (computed once, from the whole day) ---
  const { state, carbRange, rule } = resolveDayFuelState(profile, workouts)
  const { dailyTargets } = options
  const dailyProtein = Math.round(dailyTargets?.protein ?? dailyProteinTarget(profile))
  const dayTargets =
    workouts.length > 0
      ? {
          carbs: dailyCarbTarget(profile, carbRange, carbAdjustment),
          fat: dailyFatTarget(profile)
        }
      : restDayTargets(profile, carbRange, carbAdjustment, dailyProtein)
  const dailyFat = Math.round(dailyTargets?.fat ?? dayTargets.fat)
  const dailyCarbs = Math.round(dailyTargets?.carbs ?? dayTargets.carbs)

  const breakdown = calculateDailyCalorieBreakdown(
    profile,
    workouts.map((w) => ({
      ...w,
      durationHours: w.durationHours,
      intensity: w.normalizedIntensity
    }))
  )

  const baseCaloriesMode =
    profile.baseCaloriesMode === 'MANUAL_NON_EXERCISE' ? 'MANUAL_NON_EXERCISE' : 'AUTO'

  // --- 2. WORKOUT WINDOWS, ONE SET PER SESSION BLOCK ---
  const blocks = clusterIntoSessionBlocks(workouts)
  const workoutWindows: SerializedFuelingWindow[] = []
  let intraFluidTotal = 0
  let intraSodiumTotal = 0

  const preDuration = profile.preWorkoutWindow ?? 90
  const postDuration = profile.postWorkoutWindow ?? 60

  blocks.forEach((block, blockIndex) => {
    // A day-wide override wins. Otherwise every session keeps its own strategy, and the shared
    // meals follow the session they sit next to: the first one for PRE, the last one for POST.
    const strategyOf = (workout?: NormalizedWorkout) =>
      options.strategyOverride || workout?.strategyOverride
    const preStrategy = strategyOf(block.workouts[0])
    const postStrategy = strategyOf(block.workouts[block.workouts.length - 1])
    const ordinal = blockIndex + 1
    const blockHours = block.workouts.reduce((sum, w) => sum + w.durationHours, 0)
    const blockIntensity =
      block.workouts.reduce((sum, w) => sum + w.normalizedIntensity * w.durationHours, 0) /
      (blockHours || 1)
    const isEnduranceBlock = block.workouts.some((w) => w.sportClass === 'ENDURANCE')
    const blockTitle = Array.from(new Set(block.workouts.map((w) => w.title).filter(Boolean))).join(
      ' & '
    )

    // Kept on the window too, for a view of one session
    const note = (windowNotes: string[], text: string) => {
      notes.push(text)
      windowNotes.push(text)
    }

    // --- PRE ---
    const preNotes: string[] = []
    const durationFactor = Math.min(1.0, blockHours / 1.5)
    const intensityMultiplier = blockIntensity < 0.7 ? 0.5 : blockIntensity < 0.85 ? 0.8 : 1.0
    let preCarbs =
      profile.weight *
      Math.max(0.3, durationFactor * intensityMultiplier) *
      carbDemand *
      carbAdjustment
    let preProtein = Math.round(clamp(profile.weight * 0.25, 15, mealProteinCap))
    let preFat = Math.round(clamp(profile.weight * 0.12, 5, 20))
    let preDescription = `Pre-workout fueling for ${blockTitle || 'training'}.`

    if (preStrategy === 'TRAIN_LOW') {
      preCarbs = TRAIN_LOW_PRE_CARBS_G
      note(preNotes, 'TRAIN LOW: Minimal pre-workout carbs (<10g) to maintain low glycogen state.')
    } else if (preStrategy === 'LOW_FIBER_LIQUID') {
      preCarbs = profile.weight * 0.8 * carbAdjustment
      preProtein = 15
      preFat = 2
      preDescription = 'RESCUE PROTOCOL: Low-fiber, liquid-based pre-workout fueling.'
      note(
        preNotes,
        'RESCUE PROTOCOL: Reducing pre-workout fiber and fat to minimize digestive load.'
      )
    } else if (state === 3 || blockHours > 3) {
      preCarbs = profile.weight * 2.0 * carbDemand * carbAdjustment
    } else if (preStrategy === 'HIGH_CARB') {
      preCarbs = profile.weight * 2.0 * durationFactor * carbDemand * carbAdjustment
    }
    const preTarget = Math.round(Math.min(mealCarbCap, preCarbs))

    // A window of no length holds no time, so no food could ever be logged to it
    if (preDuration > 0) {
      workoutWindows.push(
        withKcal({
          type: 'PRE_WORKOUT',
          windowKey: `PRE_WORKOUT#${ordinal}`,
          startTime: new Date(block.start.getTime() - preDuration * 60000).toISOString(),
          endTime: block.start.toISOString(),
          targetCarbs: preTarget,
          ...(limitsMealCarbs(preStrategy, 'PRE_WORKOUT') ? { maxCarbs: preTarget } : {}),
          ...rescueStrategy(preStrategy),
          targetProtein: preProtein,
          targetFat: preFat,
          targetFluid: 500,
          targetSodium: 500,
          description: preDescription,
          ...(preNotes.length > 0 && { notes: preNotes }),
          status: 'PENDING',
          plannedWorkoutId: block.workouts[0]?.id,
          // A block-level window belongs to every session in the block, not just the first. Consumers
          // that filter a day's windows down to one workout need all of them.
          plannedWorkoutIds: sessionIds(block.workouts),
          workoutTitle: blockTitle
        } as SerializedFuelingWindow)
      )
    }

    // --- INTRA, one per workout that actually needs fuelling ---
    block.workouts.forEach((workout, workoutIndex) => {
      const temperatureC = extractWorkoutTemperatureC(workout)
      const sweatRate =
        profile.sweatRate && profile.sweatRate > 0
          ? profile.sweatRate
          : getEstimatedSweatRateLph({
              intensity: workout.normalizedIntensity,
              temperatureC,
              fallback: 0.8
            })
      const sodiumPerLiter = profile.sodiumTarget ?? 750
      // A leg is fueled at the rate of its whole race. Nobody eats or drinks while swimming.
      const isSwim = sportFamily(workout.type) === 'Swim'
      const isSwimLeg = isSwim && Boolean(workout.raceDurationSec)
      const raceSeconds =
        workout.raceDurationSec && !isSwim
          ? Math.max(workout.raceDurationSec, workout.durationSec)
          : workout.durationSec
      const race = workout.isRace
        ? raceFueling({
            seconds: raceSeconds,
            weightKg: profile.weight,
            carbLimitPerHour: intraCarbLimitPerHour(profile),
            sweatRateLph: profile.sweatRate || DEFAULT_SWEAT_RATE_LPH,
            sodiumMgPerLiter: sodiumPerLiter
          })
        : null
      const perHour = race
        ? race.carbsPerHour
        : resolveIntraCarbsPerHour(profile, workout, strategyOf(workout), carbAdjustment)
      const intraCarbs = Math.round(
        race
          ? raceCarbs(
              race.carbsTotal * (workout.durationSec / raceSeconds),
              workout.durationHours,
              strategyOf(workout),
              carbAdjustment
            )
          : perHour * workout.durationHours
      )
      const fluidPerHour = race ? (race.fluidPerHourMl?.high ?? 0) : sweatRate * 1000
      const sodiumPerHour = race ? (race.sodiumPerHourMg ?? 0) : sodiumPerLiter * sweatRate
      const intraFluid = Math.round(fluidPerHour * workout.durationHours)
      const intraSodium = Math.round(sodiumPerHour * workout.durationHours)

      intraFluidTotal += intraFluid
      intraSodiumTotal += intraSodium

      // A session that needs no carbohydrate does not deserve a window; emitting it anyway is what
      // produced the empty "0g" cards that then counted as critical gaps. Its sweat loss still
      // contributes to the day's fluid target above. Only long endurance sessions keep a zero-carb
      // window, because in-session drinking genuinely needs planning there.
      if (
        isSwimLeg ||
        (intraCarbs <= 0 && (workout.sportClass !== 'ENDURANCE' || workout.durationHours < 1))
      ) {
        return
      }

      const intraNotes: string[] = []
      if (intraCarbs > 0 && perHour >= intraCarbLimitPerHour(profile)) {
        note(
          intraNotes,
          `Intra-ride carbs capped at ${Math.round(perHour)}g/hr for ${workout.title || 'training'}.`
        )
      }

      workoutWindows.push(
        withKcal({
          type: 'INTRA_WORKOUT',
          windowKey: `INTRA_WORKOUT#${ordinal}.${workoutIndex + 1}`,
          startTime: workout.start.toISOString(),
          endTime: workout.end.toISOString(),
          targetCarbs: intraCarbs,
          ...rescueStrategy(strategyOf(workout)),
          targetProtein: 0,
          targetFat: 0,
          targetFluid: intraFluid,
          targetSodium: intraSodium,
          description: `Fuel State ${state} (${
            state === 1 ? 'Eco' : state === 2 ? 'Steady' : 'Performance'
          }): ${Math.round(workout.durationHours * 10) / 10}h ${workout.title || 'session'}.`,
          ...(intraNotes.length > 0 && { notes: intraNotes }),
          status: 'PENDING',
          supplements: extractSupplements(
            workout.durationHours,
            workout.normalizedIntensity,
            profile.dietaryConstraints,
            profile.enabledSupplements
          ),
          plannedWorkoutId: workout.id,
          plannedWorkoutIds: sessionIds([workout]),
          workoutTitle: workout.title
        } as SerializedFuelingWindow)
      )
    })

    // --- POST ---
    const postNotes: string[] = []
    const postBaseMultiplier =
      1.2 * durationFactor * (postStrategy === 'HIGH_CARB' ? 1 : intensityMultiplier)
    let postCarbs =
      profile.weight *
      Math.max(0.4, postBaseMultiplier) *
      carbDemand *
      carbAdjustment *
      (isEnduranceBlock ? 1 : 0.7)
    let postProtein = Math.round(clamp(profile.weight * 0.4, 25, mealProteinCap))
    let postFat = Math.round(clamp(profile.weight * 0.18, 8, 25))
    let postDescription = `Recovery window after ${blockTitle || 'training'}.`

    if (postStrategy === 'TRAIN_LOW') {
      postProtein = Math.round(clamp(profile.weight * 0.55, 35, mealProteinCap))
      note(postNotes, 'TRAIN LOW: Increased post-workout protein to support muscle repair.')
    } else if (postStrategy === 'LOW_FIBER_LIQUID') {
      postCarbs = profile.weight * 1.0 * carbAdjustment
      postProtein = 40
      postFat = 5
      postDescription = 'RESCUE PROTOCOL: Rapid-absorption recovery fueling.'
      note(
        postNotes,
        'RESCUE PROTOCOL: Focusing on rapid protein and carb absorption with minimal fat.'
      )
    }

    if (postDuration > 0) {
      const postTarget = Math.round(Math.min(mealCarbCap, postCarbs))
      workoutWindows.push(
        withKcal({
          type: 'POST_WORKOUT',
          windowKey: `POST_WORKOUT#${ordinal}`,
          startTime: block.end.toISOString(),
          endTime: new Date(block.end.getTime() + postDuration * 60000).toISOString(),
          targetCarbs: postTarget,
          ...(limitsMealCarbs(postStrategy, 'POST_WORKOUT') ? { maxCarbs: postTarget } : {}),
          targetProtein: postProtein,
          targetFat: postFat,
          targetFluid: 750,
          targetSodium: 0,
          description: postDescription,
          ...(postNotes.length > 0 && { notes: postNotes }),
          status: 'PENDING',
          plannedWorkoutId: block.workouts[block.workouts.length - 1]?.id,
          plannedWorkoutIds: sessionIds(block.workouts),
          workoutTitle: blockTitle
        } as SerializedFuelingWindow)
      )
    }
  })

  // --- 3. DAILY BASE SLOTS ---
  // Meal-pattern slots that fall inside a workout window are already covered by the PRE/POST meal,
  // so they are dropped rather than duplicated. Nor is a meal eaten during a session that has no
  // window of its own: the POST meal takes its place, or without one it waits for the end.
  const occupiedRanges = [
    ...workoutWindows.map((w) => ({
      start: new Date(w.startTime).getTime(),
      end: new Date(w.endTime).getTime()
    })),
    ...(postDuration > 0
      ? workouts.map((w) => ({ start: w.start.getTime(), end: w.end.getTime() }))
      : [])
  ]
  const afterSession = (slot: MealSlotInput) => {
    const isOccupied = occupiedRanges.some(
      (range) => slot.at.getTime() >= range.start && slot.at.getTime() < range.end
    )
    const session = workouts.find((w) => slot.at >= w.start && slot.at < w.end)
    return session && !isOccupied ? { ...slot, at: session.end } : slot
  }

  // Keys are assigned across every slot the day has, before the workout-overlap filter, so a slot's
  // identity depends on the meal pattern alone and not on which sessions happen to be scheduled.
  const orderedSlots = (options.mealSlots || [])
    .filter((slot) => slot?.at instanceof Date && !Number.isNaN(slot.at.getTime()))
    .sort((a, b) => a.at.getTime() - b.at.getTime())
  const slotWindowKeys = assignSlotWindowKeys(orderedSlots.map((slot) => slot.name))

  const baseWindows: SerializedFuelingWindow[] = orderedSlots
    .map((slot, index) => ({
      slot: afterSession(slot),
      windowKey: slotWindowKeys[index] as string
    }))
    .filter(({ slot }) => {
      const at = slot.at.getTime()
      return !occupiedRanges.some((range) => at >= range.start && at < range.end)
    })
    .map(({ slot, windowKey }) =>
      withKcal({
        type: 'DAILY_BASE',
        windowKey,
        slotName: slot.name,
        startTime: slot.at.toISOString(),
        endTime: new Date(slot.at.getTime() + 60 * 60 * 1000).toISOString(),
        targetCarbs: 0,
        targetProtein: 0,
        targetFat: 0,
        targetFluid: 400,
        targetSodium: 0,
        description: `Daily baseline ${slot.name.toLowerCase()}.`,
        status: 'PENDING'
      } as SerializedFuelingWindow)
    )

  // --- 4. RECONCILE MACROS AGAINST DAILY TARGETS ---
  const allWindows = [...workoutWindows, ...baseWindows].sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  )

  const reconcile = options.reconcile ?? true

  let unplacedCarbs = 0
  let unplacedProtein = 0
  let unplacedFat = 0
  if (reconcile) {
    limitBaseShare(allWindows, 'targetFluid', DAILY_BASE_FLUID_ML)
    limitBaseShare(allWindows, 'targetSodium', DAILY_BASE_SODIUM_MG)
    unplacedCarbs = distributeCarbs(allWindows, dailyCarbs, mealCarbCap, notes)
    unplacedProtein = distributeProtein(
      allWindows,
      dailyProtein,
      mealProteinCap,
      Math.floor(profile.weight * MAX_MEAL_PROTEIN_PER_KG)
    )
    unplacedFat = distributeFat(allWindows, dailyFat, profile.weight * POST_FAT_CAP_PER_KG)
    if (unplacedProtein > 0 || unplacedFat > 0) {
      notes.push(
        `${unplacedProtein}g of protein and ${unplacedFat}g of fat have no meal window on this day. Eat them outside the training windows, or add a meal slot.`
      )
    }
  }

  allWindows.forEach((w, index) => {
    Object.assign(w, withKcal(w))
    // Ordinal is only used for display ordering; the stable identity is windowKey.
    ;(w as any).ordinal = index + 1
  })

  // When reconciling, the carbohydrate of the windows is the day's budget. Protein and fat are
  // daily needs that stay as configured, also on a day whose windows cannot hold all of it.
  const carbsTotal = reconcile
    ? allWindows.reduce((sum, w) => sum + (w.targetCarbs || 0), 0)
    : dailyCarbs

  const macroCalories = calculateMacroTargetCalories(carbsTotal, dailyProtein, dailyFat)

  return {
    windows: allWindows,
    dailyTotals: {
      calories: macroCalories,
      carbs: carbsTotal,
      unplacedCarbs,
      protein: dailyProtein,
      unplacedProtein,
      fat: dailyFat,
      unplacedFat,
      fluid: intraFluidTotal + DAILY_BASE_FLUID_ML,
      sodium: intraSodiumTotal + DAILY_BASE_SODIUM_MG,
      baseCalories: breakdown.baseCalories,
      baseCaloriesMode,
      activityCalories: breakdown.activityCalories,
      adjustmentCalories: breakdown.adjustmentCalories,
      fuelState: state,
      ...(rule && { fuelStateRule: rule }),
      trainingHours: Number(workouts.reduce((sum, w) => sum + w.durationHours, 0).toFixed(3)),
      workoutCalories: breakdown.workouts.map((w) => ({
        title: w.title,
        calories: w.calories,
        sourceType: w.sourceType
      }))
    },
    notes: Array.from(new Set(notes))
  }
}

/**
 * Distributes a budget across slots by water-filling: every slot rises to a common level, except
 * that it never drops below its floor nor rises above the cap. This keeps the day even without
 * letting one surviving meal slot absorb everything the workout windows could not take.
 *
 * Returns whatever could not be placed.
 */
function waterFill(
  slots: { floor: number; cap: number; assign: (value: number) => void }[],
  budget: number
): number {
  if (slots.length === 0) return budget

  const valueAt = (level: number) =>
    slots.reduce((sum, s) => sum + Math.min(s.cap, Math.max(s.floor, level)), 0)

  const maxCap = Math.max(...slots.map((s) => s.cap))

  // Floors alone can exceed the budget on a very light day; scale them back proportionally.
  const floorTotal = valueAt(0)
  if (floorTotal > budget) {
    const scale = floorTotal > 0 ? budget / floorTotal : 0
    slots.forEach((s) => s.assign(Math.min(s.cap, s.floor) * scale))
    return 0
  }

  if (valueAt(maxCap) <= budget) {
    slots.forEach((s) => s.assign(s.cap))
    return budget - valueAt(maxCap)
  }

  let low = 0
  let high = maxCap
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2
    if (valueAt(mid) < budget) low = mid
    else high = mid
  }

  slots.forEach((s) => s.assign(Math.min(s.cap, Math.max(s.floor, high))))
  return 0
}

/**
 * Intra-workout carbohydrate is fixed by physiology, so it is spent first. What remains of the
 * daily target is water-filled across the day's eating windows, using each window's physiological
 * need as its floor and one sitting's worth as its cap. A window limited by its session's strategy
 * stays at that limit.
 *
 * Returns what does not fit into the day's sittings. What a strategy holds back on purpose is not
 * part of it, so it is not moved to another day either.
 */
function distributeCarbs(
  windows: SerializedFuelingWindow[],
  dailyCarbs: number,
  mealCarbCap: number,
  notes: string[]
): number {
  const intraWindows = windows.filter((w) => w.type === 'INTRA_WORKOUT')
  const eatingWindows = windows.filter((w) => w.type !== 'INTRA_WORKOUT')

  const intraTotal = intraWindows.reduce((sum, w) => sum + (w.targetCarbs || 0), 0)
  const budget = Math.max(0, dailyCarbs - intraTotal)

  if (eatingWindows.length === 0) {
    if (budget > 0) {
      notes.push(
        `${Math.round(budget)}g of carbohydrate has no eating window on this day; add meal slots in your nutrition settings.`
      )
    }
    return Math.round(budget)
  }

  const unplaced = waterFill(
    eatingWindows.map((w) => ({
      // PRE/POST arrive carrying their physiological target, which becomes their floor.
      floor: Math.min(mealCarbCap, w.targetCarbs || 0),
      cap: Math.min(mealCarbCap, w.maxCarbs ?? mealCarbCap),
      assign: (value: number) => {
        w.targetCarbs = Math.round(value)
      }
    })),
    budget
  )

  const limitedWindows = eatingWindows.filter((w) => w.maxCarbs !== undefined)
  const limitedTotal = limitedWindows.reduce((sum, w) => sum + (w.targetCarbs || 0), 0)
  settleDrift(
    eatingWindows.filter((w) => w.maxCarbs === undefined),
    budget - unplaced - limitedTotal,
    (w) => w.targetCarbs || 0,
    (w, value) => {
      w.targetCarbs = value
    },
    mealCarbCap
  )

  if (unplaced >= 10) {
    notes.push(
      `${Math.round(unplaced)}g of carbohydrate exceeds what your meal slots can absorb. Add a snack slot or split a session.`
    )
  }

  const heldBack = limitedWindows.reduce(
    (sum, w) => sum + Math.max(0, mealCarbCap - (w.maxCarbs ?? mealCarbCap)),
    0
  )
  return Math.round(Math.max(0, unplaced - heldBack))
}

/** Keeps what is taken outside of training within the day's base, however many windows share it. */
function limitBaseShare(
  windows: SerializedFuelingWindow[],
  field: 'targetFluid' | 'targetSodium',
  base: number
) {
  const baseWindows = windows.filter((w) => w.type !== 'INTRA_WORKOUT')
  const total = baseWindows.reduce((sum, w) => sum + (w[field] || 0), 0)
  if (total <= base) return
  baseWindows.forEach((w) => {
    w[field] = Math.floor(((w[field] || 0) * base) / total / 10) * 10
  })
}

/**
 * Rounding each window independently drifts the total by a gram or two. Settle the difference on
 * the largest window with room below `cap` so the day's windows add up to the stated target exactly.
 */
function settleDrift(
  windows: SerializedFuelingWindow[],
  target: number,
  read: (w: SerializedFuelingWindow) => number,
  write: (w: SerializedFuelingWindow, value: number) => void,
  cap = Infinity
) {
  let drift = target - windows.reduce((sum, w) => sum + read(w), 0)
  for (const window of [...windows].sort((a, b) => read(b) - read(a))) {
    if (drift === 0) return
    const before = read(window)
    const after = Math.max(0, Math.min(before + drift, Math.max(before, cap)))
    write(window, after)
    drift -= after - before
  }
}

/** Fills the windows in the given order, each up to `cap`. Returns what is left over. */
function fillInOrder(
  windows: SerializedFuelingWindow[],
  macro: 'targetProtein' | 'targetFat',
  amount: number,
  cap: number
): number {
  let left = Math.max(0, amount)
  for (const window of windows) {
    // The strategy of these meals keeps them small on purpose
    if (window.maxCarbs !== undefined) continue
    const added = Math.min(left, Math.max(0, Math.floor(cap) - (window[macro] || 0)))
    window[macro] = (window[macro] || 0) + added
    left -= added
  }
  return left
}

/** Returns what does not fit into the day's sittings. */
function distributeProtein(
  windows: SerializedFuelingWindow[],
  dailyProtein: number,
  mealProteinCap: number,
  maxMealProtein: number
): number {
  const eatingWindows = windows.filter((w) => w.type !== 'INTRA_WORKOUT')
  if (eatingWindows.length === 0) return dailyProtein

  const anchored = eatingWindows.filter(
    (w) => w.type === 'PRE_WORKOUT' || w.type === 'POST_WORKOUT'
  )
  const anchoredTotal = anchored.reduce((sum, w) => sum + (w.targetProtein || 0), 0)

  // If the workout windows alone already exceed the daily goal, scale them back instead of
  // letting the day overshoot.
  if (anchoredTotal > dailyProtein && anchoredTotal > 0) {
    const scale = dailyProtein / anchoredTotal
    anchored.forEach((w) => {
      w.targetProtein = Math.round((w.targetProtein || 0) * scale)
    })
    windows
      .filter((w) => w.type === 'DAILY_BASE')
      .forEach((w) => {
        w.targetProtein = 0
      })
    settleDrift(
      anchored,
      dailyProtein,
      (w) => w.targetProtein || 0,
      (w, value) => {
        w.targetProtein = value
      }
    )
    return 0
  }

  const baseWindows = eatingWindows.filter(
    (w) => w.type !== 'PRE_WORKOUT' && w.type !== 'POST_WORKOUT'
  )
  const recoveryFirst = [
    ...anchored.filter((w) => w.type === 'POST_WORKOUT'),
    ...anchored.filter((w) => w.type === 'PRE_WORKOUT')
  ]
  if (baseWindows.length === 0) {
    return fillInOrder(recoveryFirst, 'targetProtein', dailyProtein - anchoredTotal, mealProteinCap)
  }

  const remaining = Math.max(0, dailyProtein - anchoredTotal)
  // Meals above the ceiling only when the meals around the sessions are full too
  const overCeiling = Math.max(0, remaining - Math.floor(mealProteinCap) * baseWindows.length)
  const forBase =
    remaining -
    overCeiling +
    fillInOrder(recoveryFirst, 'targetProtein', overCeiling, mealProteinCap)
  const placed = Math.min(forBase, maxMealProtein * baseWindows.length)
  baseWindows.forEach((w, index) => {
    // Whole grams that add up exactly
    w.targetProtein =
      Math.floor(placed / baseWindows.length) + (index < placed % baseWindows.length ? 1 : 0)
  })
  return forBase - placed
}

/** Returns what does not fit into the day's sittings. */
function distributeFat(
  windows: SerializedFuelingWindow[],
  dailyFat: number,
  postFatCap: number
): number {
  const eatingWindows = windows.filter((w) => w.type !== 'INTRA_WORKOUT')
  if (eatingWindows.length === 0) return dailyFat

  const anchored = eatingWindows.filter(
    (w) => w.type === 'PRE_WORKOUT' || w.type === 'POST_WORKOUT'
  )
  const anchoredTotal = anchored.reduce((sum, w) => sum + (w.targetFat || 0), 0)

  if (anchoredTotal > dailyFat && anchoredTotal > 0) {
    const scale = dailyFat / anchoredTotal
    anchored.forEach((w) => {
      w.targetFat = Math.round((w.targetFat || 0) * scale)
    })
    windows
      .filter((w) => w.type === 'DAILY_BASE')
      .forEach((w) => {
        w.targetFat = 0
      })
    settleDrift(
      anchored,
      dailyFat,
      (w) => w.targetFat || 0,
      (w, value) => {
        w.targetFat = value
      }
    )
    return 0
  }

  const baseWindows = eatingWindows.filter(
    (w) => w.type !== 'PRE_WORKOUT' && w.type !== 'POST_WORKOUT'
  )
  if (baseWindows.length === 0) {
    // Fat before a session slows digestion, so only the meals after it take more
    return fillInOrder(
      anchored.filter((w) => w.type === 'POST_WORKOUT'),
      'targetFat',
      dailyFat - anchoredTotal,
      postFatCap
    )
  }

  const share = Math.max(0, dailyFat - anchoredTotal) / baseWindows.length
  baseWindows.forEach((w) => {
    w.targetFat = Math.round(share)
  })

  settleDrift(
    eatingWindows,
    dailyFat,
    (w) => w.targetFat || 0,
    (w, value) => {
      w.targetFat = value
    }
  )
  return 0
}

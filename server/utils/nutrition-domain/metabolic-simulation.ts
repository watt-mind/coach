import { getStartOfLocalDateUTC } from '../../../shared/local-day'
import { differenceInMinutes } from 'date-fns'
import { fromZonedTime, formatInTimeZone } from 'date-fns-tz'
import {
  ABSORPTION_PROFILES,
  getAbsorbedFraction,
  getAbsorbedInInterval,
  getProfileForItem,
  type AbsorptionType
} from './absorption'
import { DEFAULT_WORKOUT_INTENSITY, getWorkoutDate } from './workout'
import type {
  DayCarryOver,
  GlycogenResult,
  EnergyPoint,
  GlycogenBreakdown,
  MealContext,
  WorkoutEvent
} from './types'
import {
  PASSIVE_REHYDRATION_END_HOUR,
  PASSIVE_REHYDRATION_ML_PER_HOUR,
  PASSIVE_REHYDRATION_START_HOUR,
  NO_EXERCISE_DEBT_DECAY_ML_PER_HOUR
} from '../nutrition/hydration'
import { creditedWindowOfItem } from '../nutrition/logged-window'
import { extractWorkoutTemperatureC, getEstimatedSweatRateLph } from '../nutrition/sweat-rate'
import { assumedMealWater, getItemHydrationContributionMl } from '../nutrition/totals'
import { mealTypeForSlotName, pickMealScheduledTime } from '../nutrition/meal-pattern'
import { hasNoDuration } from '../planned-workout-kind'
import { getSportFuelingClass, type SportFuelingClass } from './day-plan'
import { calculateMacroTargetCalories } from './energy'

/**
 * Retained at 1 so the drain has a single source of truth.
 *
 * A flat 1.25 used to sit on top of an already-calibrated table, applied to carbohydrate but not to
 * calories. The uplift is now folded into the anchors below, where it can be reasoned about.
 */
export const WORKOUT_DRAIN_MULTIPLIER = 1

/**
 * The glycogen level a day should hand to the next one.
 *
 * A day with no intake information is uninformative, not evidence of depletion: the simulation
 * drains it with nothing going in, so trusting that ending would compound a fictional deficit
 * across every unlogged day. Such days are floored at the metabolic baseline. Days that do carry
 * intake data are handed on exactly as simulated, including an honest zero.
 */
export function carryForwardGlycogen(
  endLevel: number,
  dayHadIntakeData: boolean,
  metabolicFloor?: number | null
): number {
  const level = Number.isFinite(endLevel) ? endLevel : 0
  if (dayHadIntakeData) return level

  const floor = Number.isFinite(metabolicFloor as number) ? Number(metabolicFloor) : 0.6
  return Math.max(level, floor * 100)
}

/**
 * Total glycogen capacity in grams.
 *
 * Glycogen is stored in muscle and liver, so capacity tracks lean mass. Scaling on bodyweight - the
 * previous behaviour - flatters heavier, less lean athletes: at 8 g/kg a 100kg rider at 30% body fat
 * was credited 800g, well beyond what their muscle mass can hold.
 *
 * Lean mass is used whenever body composition is known. Without it the bodyweight basis is kept, so
 * athletes who have never logged body fat see no change.
 */
export const GLYCOGEN_G_PER_KG_BODYWEIGHT = 8
export const GLYCOGEN_G_PER_KG_LEAN_MASS = 9
export const MIN_GLYCOGEN_CAPACITY_G = 100

export function resolveGlycogenCapacityG(settings: any): number {
  const weight = Number(settings?.weight || settings?.user?.weight || 75)

  const explicitLeanMass = Number(settings?.leanMassKg)
  const bodyFatPercent = Number(settings?.bodyFatPercent)

  let capacity: number
  if (Number.isFinite(explicitLeanMass) && explicitLeanMass > 0) {
    capacity = explicitLeanMass * GLYCOGEN_G_PER_KG_LEAN_MASS
  } else if (Number.isFinite(bodyFatPercent) && bodyFatPercent > 0 && bodyFatPercent < 60) {
    capacity = weight * (1 - bodyFatPercent / 100) * GLYCOGEN_G_PER_KG_LEAN_MASS
  } else {
    capacity = weight * GLYCOGEN_G_PER_KG_BODYWEIGHT
  }

  return Math.max(MIN_GLYCOGEN_CAPACITY_G, capacity)
}

/** Bounds on how far an unlogged day's assumed intake may be scaled from the plan's target. */
export const MIN_ASSUMED_INTAKE_SCALE = 0.3
export const MAX_ASSUMED_INTAKE_SCALE = 1.25

/** How close to a meal slot a logged item must be to stand for that meal. */
const MEAL_LOG_WINDOW_MS = 2 * 60 * 60 * 1000

/** The longest a pre-workout window can begin before its session. */
const MAX_WINDOW_LEAD_MS = 4 * 60 * 60 * 1000

/** Differences between a day total and its items below this are rounding, not food. */
const MIN_UNITEMIZED_KCAL = 20
const MIN_UNITEMIZED_CARBS_G = 5
/**
 * Next to logged items, a surplus this large a share of what the open meals are planned to hold
 * stands for those meals.
 */
const MIN_TOTAL_SHARE_OF_OPEN_MEALS = 1 / 3

const MEAL_COLUMNS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

/** A logged drink without carbohydrate says nothing about what was eaten. */
const isHydrationEntry = (item: any) => item?.entryType === 'HYDRATION' && !(Number(item.carbs) > 0)

const isEmptyDrink = (item: any) =>
  (item?.fluidMl || item?.water_ml || item?.waterMl) > 0 &&
  !['carbs', 'calories', 'protein', 'fat'].some((field) => Number(item[field]) > 0)

/**
 * Whether a nutrition day record holds real logged intake: either itemized meals or stored
 * day-level totals above rounding noise (e.g. synced from Apple Health or manual totals).
 */
export function hasLoggedNutritionData(dayNutrition: any): boolean {
  if (!dayNutrition) return false
  if (
    MEAL_COLUMNS.flatMap((meal) =>
      Array.isArray(dayNutrition[meal]) ? dayNutrition[meal] : []
    ).some((item: any) => !isHydrationEntry(item) && !isEmptyDrink(item))
  ) {
    return true
  }
  return (
    (Number(dayNutrition.calories) || 0) >= MIN_UNITEMIZED_KCAL ||
    (Number(dayNutrition.carbs) || 0) >= MIN_UNITEMIZED_CARBS_G
  )
}

/** The energy of a logged item, from its macros where it states none. */
const itemKcal = (item: any) =>
  Number(item?.calories) ||
  (Number(item?.carbs) || 0) * 4 + (Number(item?.protein) || 0) * 4 + (Number(item?.fat) || 0) * 9

/** What the stored day total of a nutrient holds beyond the logged items, e.g. after an upload. */
function unitemizedAmount(nutritionRecord: any, field: 'calories' | 'carbs' | 'protein' | 'fat') {
  const itemized = MEAL_COLUMNS.flatMap((meal) =>
    Array.isArray(nutritionRecord[meal]) ? nutritionRecord[meal] : []
  ).reduce(
    (sum: number, item: any) =>
      sum + (field === 'calories' ? itemKcal(item) : Number(item?.[field]) || 0),
    0
  )
  return Math.max(0, (Number(nutritionRecord[field]) || 0) - itemized)
}

/** Gut absorption ceiling per 15 minute interval (~90g/hr). */
export const INTERVAL_CARB_ABSORPTION_CAP_G = 22.5

/**
 * Where a meal in the simulation came from.
 *
 * `logged` is measured. `assumed` is the plan's target for a slot that has passed with nothing
 * logged. `projected` is the plan's target for a slot still to come. Only the first is evidence.
 */
export type MealProvenance = 'logged' | 'assumed' | 'projected'

/** Sedentary uplift applied to BMR for everyday non-training movement. */
export const RESTING_ACTIVITY_FACTOR = 1.2

/**
 * Share of resting energy expenditure drawn from the glycogen tank.
 *
 * Not the same as the carbohydrate share of resting substrate oxidation: muscle has no
 * glucose-6-phosphatase, so most resting carbohydrate use is fed by blood glucose from the liver
 * and by gluconeogenesis rather than by emptying the muscle store this model tracks.
 *
 * One third of `BMR x RESTING_ACTIVITY_FACTOR` reproduces the previous figure (40% of bare BMR)
 * exactly, so the carbohydrate and calorie drains now derive from one daily number without moving
 * any athlete's curve.
 */
export const GLYCOGEN_SHARE_OF_RESTING_ENERGY = 1 / 3

/**
 * Glycogen cost per minute at a given intensity, in grams, before the sport weighting.
 *
 * Interpolated between three anchors rather than stepped between bands: the old table jumped by
 * two thirds across a hundredth of a point at 0.9, which is not a distinction an imported intensity
 * estimate can support.
 *
 * Each anchor sits at the midpoint of one of the old bands, carrying that band's effective rate
 * (its value times the 1.25 uplift that used to be applied separately). Anchoring at midpoints
 * rather than edges keeps the curve convex, which is how carbohydrate oxidation actually behaves,
 * and avoids the interpolation running away between widely spaced anchors.
 *
 * The top anchor is deliberately below what that arithmetic gives: 4.5 g/min is already at the
 * ceiling of measured whole-body carbohydrate oxidation, and the previous effective 5.6 g/min asked
 * the athlete to burn glycogen faster than it can be oxidised.
 */
const DRAIN_ANCHORS: Array<{ intensity: number; gramsPerMin: number }> = [
  { intensity: 0.5, gramsPerMin: 0.94 },
  { intensity: 0.675, gramsPerMin: 1.88 },
  { intensity: 0.825, gramsPerMin: 3.44 },
  { intensity: 0.95, gramsPerMin: 4.5 }
]

/**
 * How much of the tabulated drain a sport actually costs.
 *
 * Mirrors the weights the fueling plan already uses: resistance work is mostly short efforts
 * separated by rest, so its glycogen turnover per elapsed minute is well below an hour of
 * continuous endurance work at the same nominal intensity.
 */
const SPORT_DRAIN_WEIGHTS: Record<SportFuelingClass, number> = {
  ENDURANCE: 1,
  RESISTANCE: 0.7,
  LOW_INTENSITY: 0.4
}

export function getGramsPerMin(
  intensity: number,
  sportClass: SportFuelingClass = 'ENDURANCE'
): number {
  const first = DRAIN_ANCHORS[0]!
  const last = DRAIN_ANCHORS[DRAIN_ANCHORS.length - 1]!

  let base: number
  if (!Number.isFinite(intensity) || intensity <= first.intensity) {
    base = first.gramsPerMin
  } else if (intensity >= last.intensity) {
    base = last.gramsPerMin
  } else {
    const upperIndex = DRAIN_ANCHORS.findIndex((anchor) => anchor.intensity > intensity)
    const upper = DRAIN_ANCHORS[upperIndex]!
    const lower = DRAIN_ANCHORS[upperIndex - 1]!
    const span = upper.intensity - lower.intensity
    const ratio = span > 0 ? (intensity - lower.intensity) / span : 0
    base = lower.gramsPerMin + (upper.gramsPerMin - lower.gramsPerMin) * ratio
  }

  return base * (SPORT_DRAIN_WEIGHTS[sportClass] ?? 1)
}

function getDateStr(date: any, timezone: string): string {
  if (date instanceof Date) {
    // `@db.Date` columns (nutrition/workout records) arrive as a UTC-midnight instant that already
    // encodes the intended calendar day, so the day key is read straight off it rather than
    // reinterpreted through the timezone - doing the latter would shift it a day for any offset.
    return date.toISOString().split('T')[0]!
  }
  if (typeof date === 'string') {
    return date.split('T')[0]!
  }
  // No date supplied at all: this is the one spot with no calendar day to anchor to, so "today" has
  // to be invented. It used to be read off the server's UTC clock, which disagrees with the
  // athlete's own "today" for roughly a third of the day depending on their offset. Anchoring it to
  // the caller's timezone instead matches how "today" is resolved everywhere else in this domain
  // (see `getUserLocalDate` / `getDateKey`).
  return formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd')
}

/**
 * Resolves the calendar day and its UTC day-start instant for a simulation run.
 *
 * Both calculators anchor every relative calculation (BMR drain, interval stepping, meal timing) to
 * these two values, so deriving them once here is what keeps a shared date resolution from drifting
 * back apart the way the per-function copies previously did.
 */
export function resolveSimulationStartTime(
  rawDate: any,
  timezone: string
): { dateStr: string; dayStart: Date } {
  const dateStr = getDateStr(rawDate, timezone)
  const dayStart = getStartOfLocalDateUTC(timezone, dateStr)
  return { dateStr, dayStart }
}

/** The next local midnight. Daylight saving makes some days 23 or 25 hours long. */
function resolveSimulationEndTime(dateStr: string, timezone: string): Date {
  const next = new Date(`${dateStr}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return getStartOfLocalDateUTC(timezone, next.toISOString().slice(0, 10))
}

/**
 * Minutes a workout lasted, resolved with one field precedence for every caller.
 *
 * `durationSec` is the canonical field on both the completed `Workout` and `PlannedWorkout` models;
 * `duration`/`plannedDuration` are legacy or synthetic aliases seen on some call sites. The two
 * calculators used to check these in different orders, which meant a workout carrying more than one
 * of these fields could report a different length depending on which function read it.
 */
export function resolveWorkoutDurationMin(workout: any): number {
  const durations = [workout?.durationSec, workout?.duration, workout?.plannedDuration]
  const known = durations.filter((value) => value !== null && value !== undefined)
  // Only a missing duration is guessed; a stored zero means that no time was planned
  const durationSec = known.find((value) => value > 0) ?? (known.length > 0 ? 0 : 3600)
  return durationSec / 60
}

/** Whether a calendar entry is exercise at all: rest days and notes are planned rows too. */
export function isExercise(workout: any): boolean {
  return !hasNoDuration(workout) && resolveWorkoutDurationMin(workout) > 0
}

/**
 * A workout's intensity (roughly an intensity factor, 0-1+), resolved with one field precedence for
 * every caller. `workIntensity` is the canonical field on `PlannedWorkout`, `intensity` on the
 * completed `Workout` model; `intensityFactor` is carried by some synthetic/derived workout objects.
 * A real workout normally only has one of these populated, so the order rarely matters in practice,
 * but the two calculators used to disagree on it, which is a mismatch waiting to happen the day a
 * caller sends an object that has more than one set.
 */
export function resolveWorkoutIntensity(workout: any): number {
  return (
    workout?.workIntensity ||
    workout?.intensityFactor ||
    workout?.intensity ||
    DEFAULT_WORKOUT_INTENSITY
  )
}

/**
 * The glycogen percentage a simulation should start from.
 *
 * An explicit starting value - including an honest zero - is evidence and is used as-is (floored at
 * 0, since a negative tank is not meaningful). Only the absence of a value falls back to the
 * metabolic floor. `calculateEnergyTimeline` and `calculateGlycogenState` used to apply this
 * distinction differently: one tolerated a non-finite explicit value by silently propagating NaN
 * through the rest of the simulation, and only one of them floored a negative value at 0.
 */
export function resolveStartingGlycogenPercentage(
  explicitPercentage: number | undefined,
  metabolicFloor: number
): number {
  const hasExplicit = explicitPercentage !== undefined && Number.isFinite(explicitPercentage)
  if (hasExplicit) return Math.max(0, explicitPercentage as number)
  return metabolicFloor * 100
}

export function parseMealDateTime(
  timeVal: unknown,
  dateStr: string,
  timezone: string
): Date | null {
  if (!timeVal) return null

  if (typeof timeVal === 'string') {
    if (/^\d{1,2}:\d{2}$/.test(timeVal)) {
      return fromZonedTime(`${dateStr}T${timeVal}:00`, timezone)
    }

    const timeOnlyMatch = timeVal.match(/^(\d{2}:\d{2}(:\d{2})?)$/)
    if (timeOnlyMatch) {
      return fromZonedTime(`${dateStr}T${timeOnlyMatch[1]}`, timezone)
    }

    // Naive local datetime (common in external logs like Yazio): interpret in user timezone.
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(timeVal)) {
      return fromZonedTime(timeVal.replace(' ', 'T'), timezone)
    }

    // Date-only values carry no time semantics. Return null so callers can apply
    // meal-pattern fallback times (Breakfast/Lunch/Dinner/Snacks).
    if (/^\d{4}-\d{2}-\d{2}$/.test(timeVal)) {
      return null
    }
  }

  const parsed = new Date(timeVal as any)
  return isNaN(parsed.getTime()) ? null : parsed
}

export function getConfiguredMealTime(mealType: string, settings: any): string | null {
  const normalized = String(mealType || '')
    .trim()
    .toLowerCase()

  if (!['breakfast', 'lunch', 'dinner', 'snacks'].includes(normalized)) {
    return null
  }

  return pickMealScheduledTime(
    normalized as 'breakfast' | 'lunch' | 'dinner' | 'snacks',
    settings?.mealPattern
  )
}

export function classifyGlycogenPercentage(percentage: number): {
  state: number
  advice: string
} {
  if (percentage > 70) {
    return {
      advice: 'Energy levels high. Ready for intensity.',
      state: 1
    }
  }
  if (percentage > 35) {
    return {
      advice: 'Moderate depletion. Focus on replenishment.',
      state: 2
    }
  }
  return {
    advice: 'Low fuel. Prioritize carbohydrate intake soon to support your next effort.',
    state: 3
  }
}

export function calculateGlycogenState(
  nutritionRecord: any,
  workouts: any[],
  settings: any,
  timezone: string,
  currentTime: Date = new Date(),
  startingPercentage?: number
): GlycogenResult {
  const C_cap = resolveGlycogenCapacityG(settings)

  const metabolicFloor = settings?.metabolicFloor || 0.6
  const baselinePct = resolveStartingGlycogenPercentage(startingPercentage, metabolicFloor)
  let currentGrams = C_cap * (baselinePct / 100)

  const targetCarbs = nutritionRecord.carbsGoal ?? 300

  let absorbedUntilNow = 0
  const mealTypes = ['breakfast', 'lunch', 'dinner', 'snacks']
  const { dateStr, dayStart } = resolveSimulationStartTime(nutritionRecord.date, timezone)

  mealTypes.forEach((type) => {
    if (Array.isArray(nutritionRecord[type])) {
      nutritionRecord[type].forEach((item: any) => {
        const timeVal = item.logged_at || item.date
        let mealTime = parseMealDateTime(timeVal, dateStr, timezone)

        if (!mealTime) {
          const configuredTime = getConfiguredMealTime(type, settings)
          if (configuredTime) {
            mealTime = parseMealDateTime(configuredTime, dateStr, timezone)
          }
        }

        if (mealTime && mealTime <= currentTime) {
          const minsSince = differenceInMinutes(currentTime, mealTime)
          const profile = item.absorptionType
            ? ABSORPTION_PROFILES[item.absorptionType as AbsorptionType] ||
              getProfileForItem(item.name || item.product_name || '')
            : getProfileForItem(item.name || item.product_name || '')

          const absorbed = getAbsorbedInInterval(0, minsSince, item.carbs || 0, profile)
          absorbedUntilNow += absorbed
        }
      })
    }
  })

  // A day total without items has no time, so all of it counts
  const actualCarbs = absorbedUntilNow + unitemizedAmount(nutritionRecord, 'carbs')

  currentGrams += actualCarbs

  const replenishmentPct = (actualCarbs / C_cap) * 100

  const minsSinceMidnight = differenceInMinutes(currentTime, dayStart)
  const dailyBmr = settings?.bmr || 1600
  const restingDailyKcal = dailyBmr * RESTING_ACTIVITY_FACTOR
  const gramsDrainedBmr =
    ((restingDailyKcal * GLYCOGEN_SHARE_OF_RESTING_ENERGY) / 4) * (minsSinceMidnight / 1440)

  currentGrams -= gramsDrainedBmr

  const bmrPctDrop = (gramsDrainedBmr / C_cap) * 100

  const depletionEvents: GlycogenBreakdown['depletion'] = []
  let totalDepletionGrams = 0

  workouts.forEach((workout) => {
    if (!isExercise(workout)) return

    const workoutStart = new Date(getWorkoutDate(workout, timezone))
    const isCompleted = workout.source === 'completed' || workout.completed === true

    const intensity = resolveWorkoutIntensity(workout)
    const durationMin = resolveWorkoutDurationMin(workout)

    const gramsPerMin =
      getGramsPerMin(intensity, getSportFuelingClass(workout.type)) * WORKOUT_DRAIN_MULTIPLIER
    const drainGramsTotal = gramsPerMin * durationMin
    const drainAmountPct = (drainGramsTotal / C_cap) * 100

    if (isCompleted) {
      totalDepletionGrams += drainGramsTotal
      depletionEvents.push({
        title: workout.title,
        value: Math.round(drainAmountPct),
        intensity,
        durationMin: Math.round(durationMin)
      })
    } else if (workoutStart <= currentTime) {
      const minsElapsed = Math.max(0, differenceInMinutes(currentTime, workoutStart))
      const effectiveMins = Math.min(durationMin, minsElapsed)
      const partialDrain = gramsPerMin * effectiveMins

      if (partialDrain > 0) {
        totalDepletionGrams += partialDrain
        depletionEvents.push({
          title: workout.title,
          value: Math.round((partialDrain / C_cap) * 100),
          intensity,
          durationMin: Math.round(effectiveMins),
          // Only planned rows have `completed`; a recording has none
          projected: workout.completed === false
        })
      }
    }
  })

  currentGrams -= totalDepletionGrams
  currentGrams = Math.max(0, Math.min(C_cap, currentGrams))

  const percentage = Math.round((currentGrams / C_cap) * 100)
  const { advice, state } = classifyGlycogenPercentage(percentage)

  return {
    percentage,
    advice,
    state,
    breakdown: {
      midnightBaseline: baselinePct,
      replenishment: {
        value: Math.round(replenishmentPct),
        actualCarbs,
        targetCarbs
      },
      depletion: depletionEvents,
      restingMetabolism: Math.round(bmrPctDrop)
    }
  }
}

export interface EnergyTimelineOptions {
  startingGlycogenPercentage?: number
  startingFluidDeficit?: number
  /** What the day before left unfinished at midnight, from its own simulation. */
  carryOver?: DayCarryOver
  now?: Date
  /**
   * Count a slot of the last two hours or later that has no meal logged yet as still to be
   * eaten in full, also when a snack or a late lunch was logged shortly before it.
   */
  expectOpenMeals?: boolean
}

export function calculateEnergyTimeline(
  nutritionRecord: any,
  workouts: any[],
  settings: any,
  timezone: string,
  ghostMeal?: any,
  options: EnergyTimelineOptions = {}
): EnergyPoint[] {
  return simulateEnergyDay(nutritionRecord, workouts, settings, timezone, ghostMeal, options).points
}

/** Minutes from one point of the simulation to the next. */
const INTERVAL = 15

/** The sessions of a day as the simulation counts them, without rest days and notes. */
export function toWorkoutEvents(workouts: any[], settings: any, timezone: string): WorkoutEvent[] {
  return workouts.filter(isExercise).map((w) => {
    const start = new Date(getWorkoutDate(w, timezone))
    const durationMin = resolveWorkoutDurationMin(w)
    const intensity = resolveWorkoutIntensity(w)
    const sweatRateLph =
      settings.sweatRate && settings.sweatRate > 0
        ? settings.sweatRate
        : getEstimatedSweatRateLph({
            intensity,
            temperatureC: extractWorkoutTemperatureC(w),
            fallback: 0.8
          })

    return {
      start,
      end: new Date(start.getTime() + durationMin * 60000),
      drainGramsPerInterval: getGramsPerMin(intensity, getSportFuelingClass(w.type)) * INTERVAL,
      drainKcalPerInterval:
        ((getGramsPerMin(intensity, getSportFuelingClass(w.type)) * 4) / 0.8) * INTERVAL,
      drainFluidPerInterval: sweatRateLph * 1000 * (INTERVAL / 60),
      title: w.title,
      intensity,
      // Only planned rows have `completed`; a recording has none
      projected: w.completed === false
    }
  })
}

type TimeSpan = { from: number; to: number }

/** Gives each session the time that no session before it in the list takes, so none counts twice. */
function withOwnTime(workouts: WorkoutEvent[]) {
  return workouts.map((workout, index) => {
    let ownTime: TimeSpan[] = [{ from: workout.start.getTime(), to: workout.end.getTime() }]
    for (const other of workouts.slice(0, index)) {
      const from = other.start.getTime()
      const to = other.end.getTime()
      ownTime = ownTime.flatMap((span) =>
        [
          { from: span.from, to: Math.min(span.to, from) },
          { from: Math.max(span.from, to), to: span.to }
        ].filter((part) => part.to > part.from)
      )
    }
    return { ...workout, ownTime }
  })
}

/**
 * Simulates one local day, from midnight to midnight.
 *
 * Exercise and digestion that go on past midnight are returned as `carryOver`. Each day counts only
 * the part that falls inside it, so the next day has to be given the carry-over of this one.
 */
export function simulateEnergyDay(
  nutritionRecord: any,
  workouts: any[],
  settings: any,
  timezone: string,
  ghostMeal?: any,
  options: EnergyTimelineOptions = {}
): {
  points: EnergyPoint[]
  carryOver: DayCarryOver
  /** What moved the tank from midnight to the point with this index */
  explain: (index: number) => GlycogenBreakdown
} {
  const { dateStr, dayStart } = resolveSimulationStartTime(nutritionRecord.date, timezone)
  const dayEnd = resolveSimulationEndTime(dateStr, timezone)
  const now = options.now || new Date()

  const points: EnergyPoint[] = []
  const INTERVAL_MS = INTERVAL * 60000
  const TOTAL_POINTS = Math.round((dayEnd.getTime() - dayStart.getTime()) / INTERVAL_MS)

  const weight = settings?.weight || settings?.user?.weight || 75
  const C_cap = resolveGlycogenCapacityG(settings)
  const metabolicFloor = settings?.metabolicFloor || 0.6

  // A goal of zero is a real one: a day locked by hand can ask for no carbohydrate
  const effectiveCarbsGoal =
    nutritionRecord.carbsGoal ?? (settings?.fuelState1Min ? settings.fuelState1Min * weight : 300)

  // The metabolic floor is a default for days the chain knows nothing about, not a correction to
  // apply to a value it does know. It used to be forced on any starting value at or below zero,
  // which meant a day that genuinely ended empty began the next morning at 60% - inventing most of
  // a tank overnight and putting a 60 point step in a line that is supposed to be continuous.
  //
  // A day that ended empty now starts empty. That reads as an athlete digging a hole, which is the
  // signal worth showing; a chain that is actually broken supplies no starting value at all and
  // still gets the floor. `resolveStartingGlycogenPercentage` is shared with `calculateGlycogenState`
  // so the two calculators cannot drift apart on this again.
  const startingPct = resolveStartingGlycogenPercentage(
    options.startingGlycogenPercentage,
    metabolicFloor
  )

  let currentGrams = C_cap * (startingPct / 100)
  let currentFluidDeficit = options.startingFluidDeficit || 0
  // The athlete can reset the debt during the day; what was lost before that moment is forgotten
  const hydrationResetAt = nutritionRecord.hydrationResetAt
    ? new Date(nutritionRecord.hydrationResetAt).getTime()
    : null

  let cumulativeKcalDelta = 0
  let cumulativeCarbDelta = 0

  // Carbohydrate (and its paired calories) that the gut cap held back this interval. It is not
  // lost - it is still sitting in the gut - so it rolls into the next interval's absorption instead
  // of vanishing, the same way the 15 minute loop below already carries every other running total
  // forward.
  let carriedGramsIn = options.carryOver?.gutCarbs ?? 0
  let carriedKcalIn = options.carryOver?.gutKcal ?? 0
  let carriedLoggedIn = options.carryOver?.gutLoggedCarbs ?? 0

  const dailyBmr = settings?.bmr || 1600
  // Both lines derive from the same daily resting figure. They used to disagree: grams came off
  // bare BMR while calories came off BMR x 1.2, so the two balances drifted apart over a rest day.
  const restingDailyKcal = dailyBmr * RESTING_ACTIVITY_FACTOR
  const intervalRestDrainGrams = (restingDailyKcal * GLYCOGEN_SHARE_OF_RESTING_ENERGY) / (4 * 96)
  const intervalRestDrainKcal = restingDailyKcal / 96
  const intervalRestFluidLoss = 50 / 96

  const actualMeals: any[] = []
  const mealTypes = ['breakfast', 'lunch', 'dinner', 'snacks']

  // A water total set by hand already holds the drinks logged before it
  const hasSetTotal = mealTypes.some(
    (type) =>
      Array.isArray(nutritionRecord[type]) &&
      nutritionRecord[type].some((item: any) => item?.setsHydrationTotal)
  )

  mealTypes.forEach((type) => {
    if (Array.isArray(nutritionRecord[type]) && nutritionRecord[type].length > 0) {
      nutritionRecord[type].forEach((item: any) => {
        const timeVal = item.logged_at || item.date

        let mealTime = parseMealDateTime(timeVal, dateStr, timezone)

        if (!mealTime) {
          const configuredTime = getConfiguredMealTime(type, settings)
          if (configuredTime) {
            mealTime = parseMealDateTime(configuredTime, dateStr, timezone)
          }
        }

        if (mealTime && !isNaN(mealTime.getTime())) {
          actualMeals.push({
            isHydrationEntry: isHydrationEntry(item),
            isEmptyDrink: isEmptyDrink(item),
            time: mealTime,
            mealType: type,
            mealChosen: item.mealChosen,
            name: item.name || item.product_name,
            totalCarbs: item.carbs || 0,
            totalKcal:
              item.calories ||
              (item.carbs || 0) * 4 + (item.protein || 0) * 4 + (item.fat || 0) * 9,
            totalFluid:
              hasSetTotal && item.coveredByHydrationTotal
                ? 0
                : getItemHydrationContributionMl(item),
            // A day total set by hand says nothing about when it was drunk
            drunkMl: item.setsHydrationTotal ? 0 : getItemHydrationContributionMl(item),
            profile: item.absorptionType
              ? ABSORPTION_PROFILES[item.absorptionType as AbsorptionType] ||
                getProfileForItem(item.name || item.product_name || '')
              : getProfileForItem(item.name || item.product_name || '')
          })
        }
      })
    }
  })

  const finalMeals = [...actualMeals]
  const todayStr = formatInTimeZone(now, timezone, 'yyyy-MM-dd')
  const isFutureDay = dateStr > todayStr

  const syntheticCandidates: any[] = []

  if (nutritionRecord.fuelingPlan?.windows) {
    nutritionRecord.fuelingPlan.windows.forEach((window: any) => {
      const targetCarbs = Number(window.targetCarbs) || 0
      const targetFluid = Number(window.targetFluid) || 0
      const targetKcal = calculateMacroTargetCalories(
        targetCarbs,
        Number(window.targetProtein) || 0,
        Number(window.targetFat) || 0
      )
      if (targetKcal > 0 || targetFluid > 0) {
        syntheticCandidates.push({
          window,
          // The meal before a session just after midnight starts on the day before, which knows
          // nothing of this plan
          time: new Date(Math.max(new Date(window.startTime).getTime(), dayStart.getTime())),
          startTime: new Date(window.startTime),
          endTime: new Date(window.endTime),
          name: window.type,
          type: window.type,
          slotName: window.slotName,
          targetCarbs,
          targetKcal,
          targetFluid,
          profile:
            ABSORPTION_PROFILES[window.absorptionType as AbsorptionType] ??
            (window.type === 'INTRA_WORKOUT'
              ? ABSORPTION_PROFILES.RAPID
              : ABSORPTION_PROFILES.BALANCED)
        })
      }
    })
  }

  // The fueling plan now carries its own DAILY_BASE windows. Only fall back to synthesizing them
  // from the meal pattern when the plan has none, otherwise every baseline meal is counted twice.
  // Plans with window keys left out a meal only where a session's own meal covers it.
  const planHasBaseWindows = Boolean(
    nutritionRecord.fuelingPlan?.windows?.some(
      (window: any) => window.type === 'DAILY_BASE' || window.windowKey
    )
  )

  if (effectiveCarbsGoal > 0 && !planHasBaseWindows) {
    const pattern =
      settings?.mealPattern && settings.mealPattern.length > 0
        ? settings.mealPattern
        : [
            { name: 'Breakfast', time: '08:00' },
            { name: 'Lunch', time: '13:00' },
            { name: 'Dinner', time: '19:00' }
          ]

    const baselineCarbPerMeal = effectiveCarbsGoal / pattern.length
    const baselineKcalPerMeal =
      calculateMacroTargetCalories(
        effectiveCarbsGoal,
        nutritionRecord.proteinGoal || 0,
        nutritionRecord.fatGoal || 0
      ) / pattern.length

    pattern.forEach((p: any) => {
      syntheticCandidates.push({
        time: fromZonedTime(`${dateStr}T${p.time}:00`, timezone),
        name: p.name,
        type: 'DAILY_BASE',
        slotName: p.name,
        targetCarbs: baselineCarbPerMeal,
        targetKcal: baselineKcalPerMeal,
        targetFluid: 0,
        profile: ABSORPTION_PROFILES.BALANCED
      })
    })
  }

  const workoutEvents = toWorkoutEvents(workouts, settings, timezone)
  const activeWorkouts = withOwnTime([...(options.carryOver?.workouts ?? []), ...workoutEvents])

  const overlapMs = (w: { ownTime: TimeSpan[] }, from: number, to: number) =>
    w.ownTime.reduce(
      (sum, span) => sum + Math.max(0, Math.min(span.to, to) - Math.max(span.from, from)),
      0
    )

  // What a day with no logged food should assume the athlete ate.
  //
  // Assuming the plan's full target says "you finished every day topped up", which pins the tank
  // full and tells the athlete nothing. Assuming nothing says "you fasted", which empties it and
  // tells them nothing either. Absence of evidence should mean absence of movement: an unlogged day
  // is modelled as energy balance, so the level ends where it began and only training moves it.
  const restingDrainGramsPerDay = intervalRestDrainGrams * TOTAL_POINTS
  const workoutDrainGrams = activeWorkouts.reduce(
    (sum, w) =>
      sum +
      (w.drainGramsPerInterval *
        WORKOUT_DRAIN_MULTIPLIER *
        overlapMs(w, dayStart.getTime(), dayEnd.getTime())) /
        INTERVAL_MS,
    0
  )

  const dayExpenditureGrams = restingDrainGramsPerDay + workoutDrainGrams
  const assumedIntakeScale =
    effectiveCarbsGoal > 0
      ? Math.min(
          MAX_ASSUMED_INTAKE_SCALE,
          Math.max(MIN_ASSUMED_INTAKE_SCALE, dayExpenditureGrams / effectiveCarbsGoal)
        )
      : 1

  const sortedCandidates = syntheticCandidates.sort((a, b) => a.time.getTime() - b.time.getTime())

  const baseSlotNames = new Set(
    sortedCandidates
      .filter((cand) => cand.type === 'DAILY_BASE')
      .map((cand) => cand.slotName?.toLowerCase())
  )

  const unitemizedKcal = unitemizedAmount(nutritionRecord, 'calories')
  const unitemizedCarbs = unitemizedAmount(nutritionRecord, 'carbs')
  const hasUnitemizedIntake =
    unitemizedKcal >= MIN_UNITEMIZED_KCAL || unitemizedCarbs >= MIN_UNITEMIZED_CARBS_G
  // Slots whose food is part of the day total
  const openSlots: any[] = []
  const passedSlots: any[] = []

  // Each logged drink covers the planned fluid of one window it was drunk in
  const drinks = actualMeals
    .filter((meal) => meal.drunkMl > 0)
    .map((meal) => ({ time: meal.time.getTime(), ml: meal.drunkMl as number }))
  const fluidStillToDrink = (cand: any, plannedMl: number) => {
    let remaining = plannedMl
    for (const drink of drinks) {
      if (drink.time < cand.time.getTime() || !(drink.time <= cand.endTime?.getTime())) continue
      const used = Math.min(drink.ml, remaining)
      drink.ml -= used
      remaining -= used
    }
    return remaining
  }

  /** The plan's meal for a slot with nothing logged, less what is already counted for it. */
  const addPlannedMeal = (
    cand: any,
    hasPassed: boolean,
    isExpected: boolean,
    taken = { carbs: 0, kcal: 0 },
    time: Date = cand.time
  ) => {
    // A slot that has not arrived yet is a projection of the plan. A slot that has passed with
    // nothing logged is an assumption that the plan was followed.
    //
    // It used to be neither: past unlogged slots contributed no intake at all, which modelled the
    // athlete as having fasted. Against production that emptied the tank on half of all training
    // days, because barely one day in a hundred carries logged food. An assumption stated as an
    // assumption is far more useful than a starvation curve presented as fact.
    const isProjected = isFutureDay || !hasPassed
    const provenance: MealProvenance = isProjected ? 'projected' : 'assumed'

    // Projected slots carry the plan as recommended; assumed slots are scaled to the day's
    // expenditure so an unlogged day neither fills nor empties the tank.
    const assumedScale = isExpected ? Math.max(1, assumedIntakeScale) : assumedIntakeScale
    const portion = isProjected ? 1 : assumedScale
    const mealCarbs = Math.max(0, cand.targetCarbs * portion - taken.carbs)

    const totalKcal = Math.max(mealCarbs * 4, cand.targetKcal * portion - taken.kcal)
    const totalFluid = fluidStillToDrink(cand, (cand.targetFluid || 0) * portion)
    // All that was planned for the session is already logged
    if (totalKcal <= 0 && totalFluid <= 0) return

    finalMeals.push({
      time,
      name: `${isProjected ? 'Planned' : 'Assumed'} ${cand.name}`,
      totalCarbs: mealCarbs,
      totalKcal,
      totalFluid,
      profile: cand.profile,
      isSynthetic: true,
      provenance
    })
  }

  const isExpectedSlot = (cand: any) =>
    Boolean(options.expectOpenMeals) && cand.time.getTime() >= now.getTime() - MEAL_LOG_WINDOW_MS

  const isNearSlot = (meal: any, cand: any) => {
    const msBefore = cand.time.getTime() - meal.time.getTime()
    if (Math.abs(msBefore) >= MEAL_LOG_WINDOW_MS) return false
    const isEarlierMeal = ['breakfast', 'lunch', 'snacks'].includes(meal.mealType)
    return !(isExpectedSlot(cand) && isEarlierMeal && msBefore > 30 * 60 * 1000)
  }

  // Food is for one session only: the one it was eaten around, else the closest one near it
  const planWindows: any[] = nutritionRecord.fuelingPlan?.windows ?? []
  const sessionSlots = sortedCandidates.filter(
    (cand) => cand.window && cand.type !== 'DAILY_BASE' && cand.type !== 'INTRA_WORKOUT'
  )
  const sessionOfMeal = new Map<any, any>()
  for (const meal of actualMeals) {
    const credited = creditedWindowOfItem(planWindows, { ...meal, at: meal.time })
    if (credited && credited.type !== 'DAILY_BASE') {
      sessionOfMeal.set(meal, credited)
      continue
    }
    // A meal the athlete named is that meal, also next to a session
    const isChosen =
      meal.mealChosen &&
      meal.mealType !== 'snacks' &&
      mealTypeForSlotName(credited?.slotName) === meal.mealType
    if (isChosen) continue
    const distance = (cand: any) =>
      Math.max(
        cand.startTime.getTime() - meal.time.getTime(),
        meal.time.getTime() - cand.endTime.getTime(),
        0
      )
    const closest = sessionSlots
      .filter((cand) => isNearSlot(meal, cand))
      .sort((a, b) => distance(a) - distance(b))[0]
    if (closest) sessionOfMeal.set(meal, closest.window)
  }

  sortedCandidates.forEach((cand: any) => {
    const windowStartTime = cand.time
    const hasPassed = windowStartTime < now
    const isExpected = isExpectedSlot(cand)

    // A baseline slot that names its meal is filled by a log of that meal only. Where the day has
    // one such main meal, it counts whenever it was eaten.
    const slotType = cand.type === 'DAILY_BASE' ? mealTypeForSlotName(cand.slotName) : null
    const isOnlyMainSlot =
      slotType !== 'snacks' &&
      sortedCandidates.filter(
        (other) => other.type === 'DAILY_BASE' && mealTypeForSlotName(other.slotName) === slotType
      ).length === 1

    // Food for this window that was logged before midnight, so the day before has counted it
    const loggedDayBefore =
      cand.startTime < dayStart &&
      (options.carryOver?.lateLogs ?? []).some(
        (time) => time >= cand.startTime && time < cand.endTime
      )

    // Food for a session is eaten all through it
    const eatenDuring = (m: any) =>
      cand.type === 'INTRA_WORKOUT' && sessionOfMeal.get(m) === cand.window

    const hasRealLog = actualMeals.some((m) => {
      // Water says nothing about food. Only a drink logged as breakfast, lunch or dinner fills its
      // own slot.
      if (m.isHydrationEntry) return false
      if (m.isEmptyDrink && (!slotType || slotType === 'snacks')) return false
      // The chat stores a meal for a custom slot under snacks, with the slot's name in front. It
      // fills that slot, whenever it was eaten, and no other one.
      const namedSlot = /^\[(.+?)\]/.exec(m.name || '')?.[1]?.toLowerCase()
      if (namedSlot && baseSlotNames.has(namedSlot)) {
        return cand.slotName?.toLowerCase() === namedSlot
      }
      if (cand.type !== 'DAILY_BASE') return sessionOfMeal.get(m) === cand.window
      if (slotType && m.mealType) {
        const isNear = Math.abs(windowStartTime.getTime() - m.time.getTime()) < MEAL_LOG_WINDOW_MS
        return m.mealType === slotType && (isOnlyMainSlot || isNear)
      }
      return isNearSlot(m, cand)
    })

    // The day builder has already fitted its own baseline windows around the sessions, and shared the
    // day's carbohydrate between all of them. Only slots taken from the meal pattern can overlap.
    const hasBetterSynthetic = sortedCandidates.some(
      (other) =>
        !planHasBaseWindows &&
        other !== cand &&
        other.type !== 'DAILY_BASE' &&
        other.targetCarbs > 0 &&
        cand.type === 'DAILY_BASE' &&
        Math.abs(other.time.getTime() - windowStartTime.getTime()) < 2 * 60 * 60 * 1000
    )

    // The day total is what was eaten, so nothing is assumed on top of it. Today it covers the slots
    // that have passed; the rest of the day is still to come.
    const isInDayTotal = hasUnitemizedIntake && (dateStr !== todayStr || (hasPassed && !isExpected))
    if (isInDayTotal && !hasBetterSynthetic) {
      passedSlots.push(cand)
      if (!hasRealLog) openSlots.push(cand)
      return
    }

    if (!hasRealLog && !loggedDayBefore && !hasBetterSynthetic) {
      addPlannedMeal(cand, hasPassed, isExpected)
    }

    // In a session that is still going on, the rest of its food is yet to come
    if (hasRealLog && hasPassed && cand.endTime > now) {
      const eaten = actualMeals.filter(eatenDuring)
      const carbs = eaten.reduce((sum, m) => sum + Number(m.totalCarbs), 0)
      const kcal = eaten.reduce((sum, m) => sum + Number(m.totalKcal), 0)
      // Its drinks too, even with all of its carbohydrate already taken
      if (eaten.length > 0) addPlannedMeal(cand, false, false, { carbs, kcal }, now)
    }
  })

  if (hasUnitemizedIntake) {
    const slots = openSlots.some((slot) => slot.targetCarbs > 0) ? openSlots : passedSlots
    const slotCarbs = slots.reduce((sum, slot) => sum + slot.targetCarbs, 0)
    const totalKcal = unitemizedKcal || unitemizedCarbs * 4
    // An upload of calories alone says nothing about carbohydrate, so the usual share is assumed
    const hasMacros =
      unitemizedCarbs > 0 ||
      unitemizedAmount(nutritionRecord, 'protein') > 0 ||
      unitemizedAmount(nutritionRecord, 'fat') > 0
    const totalCarbs = hasMacros
      ? unitemizedCarbs
      : Math.min(slotCarbs * assumedIntakeScale || Infinity, totalKcal / 8)

    // Slightly more than the logged items is not the rest of the day, so the open meals are still
    // assumed, with the surplus as a part of them
    const hasFoodItems = actualMeals.some((m) => !m.isHydrationEntry && !m.isEmptyDrink)
    const surplusCarbs = Math.max(hasMacros ? unitemizedCarbs : 0, totalKcal / 8)
    if (hasFoodItems && surplusCarbs < slotCarbs * MIN_TOTAL_SHARE_OF_OPEN_MEALS) {
      openSlots.forEach((slot) => {
        const share = slot.targetCarbs / slotCarbs
        addPlannedMeal(slot, slot.time < now, false, {
          carbs: totalCarbs * share,
          kcal: totalKcal * share
        })
      })
    }

    // The amount is known and only the time is estimated
    const addShare = (time: Date, share: number, profile: any) =>
      finalMeals.push({
        time,
        name: 'Logged total (estimated time)',
        totalCarbs: totalCarbs * share,
        totalKcal: totalKcal * share,
        totalFluid: 0,
        profile,
        provenance: 'logged' as MealProvenance
      })
    if (slotCarbs > 0) {
      slots
        .filter((slot) => slot.targetCarbs > 0)
        .forEach((slot) => addShare(slot.time, slot.targetCarbs / slotCarbs, slot.profile))
    } else {
      addShare(dayStart, 1, ABSORPTION_PROFILES.BALANCED)
    }
  }

  // The day's water total can hold more than its items, after an import for example. Only drinks
  // that were logged count as part of it: a planned drink says nothing about what was drunk.
  const loggedFluid = actualMeals.reduce((acc, m) => acc + (m.totalFluid || 0), 0)
  let otherWaterMl = (nutritionRecord.waterMl || 0) - loggedFluid

  // The water that the total assumes with a meal was drunk with that meal
  for (const [mealType, assumedMl] of Object.entries(assumedMealWater(nutritionRecord))) {
    const eatenAt = actualMeals
      .filter((m) => m.mealType === mealType && !m.isHydrationEntry && !m.isEmptyDrink)
      .map((m) => m.time.getTime())
      .filter((time) => time >= dayStart.getTime() && time < dayEnd.getTime())
    const totalFluid = Math.min(assumedMl, otherWaterMl)
    if (!eatenAt.length || totalFluid <= 0) continue

    otherWaterMl -= totalFluid
    finalMeals.push({
      time: new Date(Math.min(...eatenAt)),
      name: 'Assumed Hydration',
      totalCarbs: 0,
      totalKcal: 0,
      totalFluid,
      profile: ABSORPTION_PROFILES.RAPID,
      isSynthetic: true,
      isMealWater: true,
      provenance: 'assumed' as MealProvenance
    })
  }

  if (otherWaterMl > 0) {
    finalMeals.push({
      time: dayStart,
      name: 'Hydration',
      totalCarbs: 0,
      totalKcal: 0,
      totalFluid: otherWaterMl,
      profile: ABSORPTION_PROFILES.RAPID
    })
  }

  if (ghostMeal) {
    // A hypothetical "what if I ate this" meal is a projection, never evidence.
    finalMeals.push({
      ...ghostMeal,
      totalFluid: 0,
      name: 'Ghost Recommendation',
      isSynthetic: true,
      provenance: 'projected' as MealProvenance
    })
  }

  // Derived from the meals themselves rather than from whether the date is in the future: today is
  // half elapsed, so a day whose remaining slots are projected but whose morning went unlogged is
  // partly assumed, and saying otherwise would overstate what is known.
  const hasLoggedIntake =
    hasUnitemizedIntake || actualMeals.some((m) => !m.isHydrationEntry && !m.isEmptyDrink)
  const hasAssumedIntake = finalMeals.some((meal: any) => meal.provenance === 'assumed')
  const dayIntakeProvenance: MealProvenance = hasLoggedIntake
    ? 'logged'
    : hasAssumedIntake
      ? 'assumed'
      : 'projected'

  const manualFluidHours = new Set(
    finalMeals
      .filter((meal) => !meal.isSynthetic && (meal.totalFluid || 0) > 0)
      .map((meal) => formatInTimeZone(meal.time, timezone, 'yyyy-MM-dd-HH'))
  )

  // The day before did not know what was logged today, so its plan for the time after midnight gives
  // way to that
  const isLoggedToday = (planned: MealContext) =>
    (hasUnitemizedIntake && (dateStr !== todayStr || planned.time < now)) ||
    actualMeals.some(
      (m) =>
        !m.isHydrationEntry &&
        !m.isEmptyDrink &&
        Math.abs(m.time.getTime() - planned.time.getTime()) < MEAL_LOG_WINDOW_MS
    )
  const carriedMeals = (options.carryOver?.meals ?? []).filter(
    (meal) => !(meal.isSynthetic && meal.time >= dayStart && isLoggedToday(meal))
  )
  const digestingMeals = [...carriedMeals, ...finalMeals]

  // Running totals of what moved the tank, as they stood at each point
  let restGrams = 0
  let intakeGrams = 0
  let loggedGrams = 0
  const workoutDrains = activeWorkouts.map(() => ({ grams: 0, minutes: 0 }))
  const ledger: Array<{
    restGrams: number
    intakeGrams: number
    loggedGrams: number
    workouts: Array<{ grams: number; minutes: number }>
  }> = []

  for (let i = 0; i <= TOTAL_POINTS; i++) {
    ledger.push({
      restGrams,
      intakeGrams,
      loggedGrams,
      workouts: workoutDrains.map((drain) => ({ ...drain }))
    })
    const currentTime = new Date(dayStart.getTime() + i * INTERVAL * 60000)
    const intervalEvents: any[] = []

    const msSinceReset = hydrationResetAt === null ? -1 : currentTime.getTime() - hydrationResetAt
    if (msSinceReset >= 0 && msSinceReset < INTERVAL * 60000) currentFluidDeficit = 0

    workoutEvents.forEach((w) => {
      const msDiff = Math.abs(currentTime.getTime() - w.start.getTime())
      if (msDiff < (INTERVAL * 60000) / 2) {
        intervalEvents.push({
          name: w.title,
          type: 'workout',
          icon: 'i-ph-person-simple-bike-bold',
          carbs: -w.drainGramsPerInterval,
          fluid: w.drainFluidPerInterval
        })
      }
    })

    digestingMeals.forEach((m) => {
      if (m.time < dayStart || m.time >= dayEnd) return
      const msDiff = Math.abs(currentTime.getTime() - m.time.getTime())
      if (msDiff < (INTERVAL * 60000) / 2) {
        intervalEvents.push({
          name: m.name,
          type: 'meal',
          icon: 'i-ph-fork-knife-bold',
          carbs: m.totalCarbs,
          fluid: m.totalFluid || 0,
          isMealWater: m.isMealWater,
          provenance: (m.provenance || (m.isSynthetic ? 'assumed' : 'logged')) as MealProvenance
        })
      }
    })

    const hasEvents = intervalEvents.length > 0
    const primaryType = intervalEvents.find((e) => e.type === 'workout') ? 'workout' : 'meal'
    const eventNames = intervalEvents
      .map((e) => (typeof e.name === 'string' ? e.name.trim() : ''))
      .filter((name) => name.length > 0)
    const combinedName =
      eventNames.join(' + ') || (primaryType === 'meal' ? 'Planned Meal' : 'Planned Workout')
    const totalEventCarbs = intervalEvents.reduce((sum, e) => sum + (e.carbs || 0), 0)
    const totalEventFluid = intervalEvents.reduce((sum, e) => sum + (e.fluid || 0), 0)

    const local = formatInTimeZone(currentTime, timezone, 'yyyy-MM-dd-HH:mm')
    points.push({
      time: local.slice(-5),
      timestamp: currentTime.getTime(),
      level: Math.round((currentGrams / C_cap) * 100),
      kcalBalance: Math.round(cumulativeKcalDelta),
      carbBalance: Math.round(cumulativeCarbDelta),
      fluidDeficit: Math.round(currentFluidDeficit),
      isFuture: currentTime > now,
      intakeProvenance: dayIntakeProvenance,
      event: hasEvents ? combinedName : undefined,
      eventType: hasEvents ? primaryType : undefined,
      eventCarbs: hasEvents ? Math.round(totalEventCarbs) : undefined,
      eventFluid: hasEvents ? Math.round(totalEventFluid) : undefined,
      eventProvenance: hasEvents
        ? (intervalEvents.find((e) => e.type === 'meal')?.provenance ?? undefined)
        : undefined,
      eventIcon: hasEvents
        ? intervalEvents.filter((e) => !e.isMealWater).length > 1
          ? 'i-ph-intersect-bold'
          : intervalEvents[0].icon
        : undefined
    })

    if (i < TOTAL_POINTS) {
      currentGrams -= intervalRestDrainGrams
      restGrams += intervalRestDrainGrams
      cumulativeKcalDelta -= intervalRestDrainKcal
      cumulativeCarbDelta -= intervalRestDrainGrams
      currentFluidDeficit += intervalRestFluidLoss

      for (const [index, workout] of activeWorkouts.entries()) {
        const from = currentTime.getTime()
        const share = overlapMs(workout, from, from + INTERVAL_MS) / INTERVAL_MS
        if (share <= 0) continue

        const drop = workout.drainGramsPerInterval * WORKOUT_DRAIN_MULTIPLIER * share
        currentGrams -= drop
        workoutDrains[index]!.grams += drop
        workoutDrains[index]!.minutes += share * INTERVAL
        cumulativeKcalDelta -= workout.drainKcalPerInterval * WORKOUT_DRAIN_MULTIPLIER * share
        cumulativeCarbDelta -= drop
        currentFluidDeficit += workout.drainFluidPerInterval * share
      }

      let intervalGramsIn = 0
      let intervalKcalIn = 0
      let intervalFluidIn = 0
      let intervalLoggedIn = 0
      const hourKey = local.slice(0, -3)
      const localHour = Number(local.slice(-5, -3))
      const isPassiveWindow =
        localHour >= PASSIVE_REHYDRATION_START_HOUR && localHour < PASSIVE_REHYDRATION_END_HOUR

      digestingMeals.forEach((meal) => {
        const minsAtStart = (currentTime.getTime() - meal.time.getTime()) / 60000
        const minsAtEnd = minsAtStart + INTERVAL
        if (minsAtEnd <= 0) return

        // A meal eaten during the interval counts from the moment it was eaten
        const absorbedFraction =
          getAbsorbedFraction(minsAtEnd, meal.profile) -
          getAbsorbedFraction(Math.max(0, minsAtStart), meal.profile)
        const kcal = (meal.totalKcal || 0) * absorbedFraction
        if (meal.totalCarbs > 0) {
          intervalGramsIn += meal.totalCarbs * absorbedFraction
          intervalKcalIn += kcal
          if (!meal.isSynthetic) intervalLoggedIn += meal.totalCarbs * absorbedFraction
        } else {
          // The gut limit below is about carbohydrate, so it does not hold this back
          cumulativeKcalDelta += kcal
        }

        if (minsAtStart <= 0) intervalFluidIn += meal.totalFluid || 0
      })

      // Roughly 90g/hr, the ceiling on what the gut can take up. Whatever the cap holds back has
      // not been absorbed, so its energy must be held back with it - otherwise a big meal credited
      // calories the athlete could not yet have used.
      //
      // What the cap withholds is still in the gut, not gone: it is added to what this same meal's
      // own curve produces next interval, so a large meal is absorbed in full over several windows
      // instead of permanently losing whatever one 15 minute slice could not take up.
      const availableGramsIn = intervalGramsIn + carriedGramsIn
      const availableKcalIn = intervalKcalIn + carriedKcalIn
      const cappedGramsIn = Math.min(availableGramsIn, INTERVAL_CARB_ABSORPTION_CAP_G)
      const absorbedRatio = availableGramsIn > 0 ? cappedGramsIn / availableGramsIn : 0
      currentGrams += cappedGramsIn
      intakeGrams += cappedGramsIn
      const availableLoggedIn = intervalLoggedIn + carriedLoggedIn
      loggedGrams += availableLoggedIn * absorbedRatio
      carriedLoggedIn = availableLoggedIn * (1 - absorbedRatio)
      cumulativeKcalDelta += availableKcalIn * absorbedRatio
      cumulativeCarbDelta += cappedGramsIn
      carriedGramsIn = availableGramsIn - cappedGramsIn
      carriedKcalIn = availableKcalIn - availableKcalIn * absorbedRatio

      if (isPassiveWindow && !manualFluidHours.has(hourKey)) {
        intervalFluidIn += PASSIVE_REHYDRATION_ML_PER_HOUR * (INTERVAL / 60)
      }
      currentFluidDeficit -= intervalFluidIn
      const isRestTime =
        workoutEvents.length === 0 && !activeWorkouts.some((w) => w.end > currentTime)
      if (isRestTime) {
        currentFluidDeficit -= NO_EXERCISE_DEBT_DECAY_ML_PER_HOUR * (INTERVAL / 60)
      }
      currentFluidDeficit = Math.max(0, currentFluidDeficit)

      currentGrams = Math.max(0, Math.min(C_cap, currentGrams))
    }
  }

  const percentOfTank = (grams: number) => Math.round((grams / C_cap) * 100)
  const explain = (index: number): GlycogenBreakdown => {
    const at = ledger[index]!
    return {
      midnightBaseline: startingPct,
      replenishment: {
        value: percentOfTank(at.intakeGrams),
        actualCarbs: at.loggedGrams,
        targetCarbs: nutritionRecord.carbsGoal ?? 300
      },
      depletion: activeWorkouts.flatMap((workout, i) => {
        const { grams, minutes } = at.workouts[i]!
        if (grams <= 0) return []
        return [
          {
            title: workout.title,
            value: percentOfTank(grams),
            intensity: workout.intensity,
            durationMin: Math.round(minutes),
            projected: workout.projected
          }
        ]
      }),
      restingMetabolism: percentOfTank(at.restGrams)
    }
  }

  return {
    points,
    explain,
    carryOver: {
      meals: digestingMeals
        .filter(
          (meal) =>
            getAbsorbedFraction((dayEnd.getTime() - meal.time.getTime()) / 60000, meal.profile) <
            0.999
        )
        .map((meal) => ({
          time: meal.time,
          name: meal.name,
          totalCarbs: meal.totalCarbs,
          totalKcal: meal.totalKcal,
          totalFluid: meal.totalFluid,
          profile: meal.profile,
          isSynthetic: meal.isSynthetic,
          provenance: meal.provenance
        })),
      workouts: activeWorkouts
        .filter((w) => w.end > dayEnd)
        .map(({ ownTime: _, ...workout }) => workout),
      lateLogs: actualMeals
        .filter((m) => !m.isHydrationEntry && !m.isEmptyDrink)
        .map((m) => m.time)
        .filter((time) => time.getTime() >= dayEnd.getTime() - MAX_WINDOW_LEAD_MS),
      gutCarbs: carriedGramsIn,
      gutKcal: carriedKcalIn,
      gutLoggedCarbs: carriedLoggedIn
    }
  }
}

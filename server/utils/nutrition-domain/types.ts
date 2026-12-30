import type { AbsorptionProfile } from './absorption'

export interface GlycogenBreakdown {
  midnightBaseline: number
  replenishment: {
    /** From logged food, which the app names as its source */
    value: number
    /** From assumed and planned meals, on top of `value` */
    notLogged: number
    actualCarbs: number
    targetCarbs: number
  }
  depletion: Array<{
    title: string
    value: number
    intensity: number
    durationMin: number
    /** A planned session that nothing is recorded for */
    projected?: boolean
  }>
  restingMetabolism?: number
}

export interface EnergyPoint {
  time: string
  timestamp: number
  level: number
  kcalBalance: number
  carbBalance: number
  fluidDeficit: number
  isFuture: boolean
  event?: string
  eventType?: 'workout' | 'meal'
  eventIcon?: string
  eventCarbs?: number
  eventFluid?: number
  /**
   * Provenance of the meal marker on this point, when there is one. Charts must key styling off
   * this rather than off the event label - matching on display text broke silently the moment the
   * labels were reworded.
   */
  eventProvenance?: 'logged' | 'assumed' | 'projected'
  /**
   * Whether this point's intake is measured, assumed from the plan, or projected forward.
   *
   * Barely one production day in a hundred carries logged food, so most of the curve is inference.
   * Clients must be able to tell the difference rather than present all of it as fact.
   */
  intakeProvenance?: 'logged' | 'assumed' | 'projected'
}

export interface MealContext {
  time: Date
  name: string
  totalCarbs: number
  totalKcal: number
  totalFluid: number
  profile: AbsorptionProfile
  isSynthetic?: boolean
  /** Whether this meal is measured, assumed from the plan, or projected forward. */
  provenance?: 'logged' | 'assumed' | 'projected'
}

export interface WorkoutEvent {
  start: Date
  end: Date
  drainGramsPerInterval: number
  drainKcalPerInterval: number
  drainFluidPerInterval: number
  title: string
  intensity: number
  /** A planned session that nothing is recorded for */
  projected: boolean
}

/** What is still going on when a simulated day ends at midnight. */
export interface DayCarryOver {
  /** Meals not fully digested yet, with the time they were eaten */
  meals: MealContext[]
  workouts: WorkoutEvent[]
  /** When food was logged late in the day, for a window of the next day that had begun by then */
  lateLogs?: Date[]
  /** Released by meals but above what the gut could take up so far */
  gutCarbs: number
  gutKcal: number
  /** The part of `gutCarbs` that comes from logged food */
  gutLoggedCarbs?: number
}

export interface MetabolicContext {
  userId: string
  date: Date
  timezone: string
  now: Date
}

export interface FuelingProfile {
  weight: number // kg
  ftp: number // watts, 0 when unknown
  sportSettings?: {
    id?: string
    createdAt?: Date | string
    isDefault?: boolean
    types?: string[] | null
    ftp?: number | null
    lthr?: number | null
    indoorFtp?: number | null
  }[]
  currentCarbMax: number // g/hr
  sodiumTarget?: number // mg/L
  sweatRate?: number // L/hr
  preWorkoutWindow?: number // min (default 90)
  postWorkoutWindow?: number // min (default 60)
  fuelingSensitivity?: number
  carbScalingFactor?: number
  fuelState1Trigger?: number
  fuelState1Min?: number
  fuelState1Max?: number
  fuelState2Trigger?: number
  fuelState2Min?: number
  fuelState2Max?: number
  fuelState3Min?: number
  fuelState3Max?: number
  bmr?: number
  activityLevel?: string
  baseCaloriesMode?: 'AUTO' | 'MANUAL_NON_EXERCISE'
  nonExerciseBaseCalories?: number
  targetAdjustmentPercent?: number
  goalProfile?: string
  baseProteinPerKg?: number
  baseFatPerKg?: number
  dietaryConstraints?: string[]
  /** The supplements the athlete uses. Without it, every fitting one is listed. Electrolytes are
   *  always listed: an empty list is also the default of an athlete who never chose. */
  enabledSupplements?: string[]
}

export interface CalorieBreakdown {
  baseCalories: number
  baseCaloriesMode: 'AUTO' | 'MANUAL_NON_EXERCISE'
  activityCalories: number
  adjustmentCalories: number
  totalTarget: number
  workouts: {
    title: string
    calories: number
    intensity: number
    durationHours: number
    sourceType?: 'actual' | 'estimated'
  }[]
}

export interface WorkoutContext {
  id: string
  title: string
  durationSec: number // seconds
  tss?: number | null
  intensityFactor?: number | null
  workIntensity?: number | null // 0-1
  intensity?: number | null // legacy fallback from completed workouts
  type?: string | null
  startTime?: Date | null
  strategyOverride?: string // e.g. 'TRAIN_LOW', 'HIGH_CARB'
  date: Date
  avgTemp?: number | null
  rawJson?: any
}

export interface SerializedFuelingWindow {
  type:
    | 'PRE_WORKOUT'
    | 'INTRA_WORKOUT'
    | 'POST_WORKOUT'
    | 'general_day'
    | 'DAILY_BASE'
    | 'TRANSITION'
    | 'WORKOUT_EVENT'
  /**
   * Stable identity for the window within its day, e.g. `PRE_WORKOUT#1` or `DAILY_BASE:breakfast`.
   * Used as the persistence key for planned meals so that several windows of the same type on one
   * day no longer collapse onto a single NutritionPlanMeal row.
   */
  windowKey?: string
  startTime: string // ISO string
  endTime: string // ISO string
  targetCarbs: number // grams
  /** Set when the session's strategy limits this meal, so carbohydrate is never added above it. */
  maxCarbs?: number
  /** The rescue strategy of the window, which also limits the recipes for it. */
  fuelingStrategy?: string
  /** Set where a chosen meal stands in for the target of the window. */
  absorptionType?: string
  targetProtein: number // grams
  targetFat: number // grams
  targetFluid: number // ml
  targetSodium: number // mg
  targetKcal?: number // kcal, derived from the macro targets
  description: string
  /** The notes of the plan that are about this window. */
  notes?: string[]
  /** Contextual coaching line shown with the window (carb loading, hydration debt, boosts). */
  advice?: string
  label?: string
  slotName?: string
  status: 'PENDING' | 'HIT' | 'MISSED' | 'PARTIAL'
  /** The completed sessions that this window's targets were already raised for. */
  boostedWorkoutIds?: string[]
  supplements?: string[]
  plannedWorkoutId?: string
  /**
   * Every session this window serves. Block-level pre/post windows cover more than one workout, so
   * `plannedWorkoutId` alone cannot answer "does this window belong to workout X".
   */
  plannedWorkoutIds?: string[]
  workoutTitle?: string
  ordinal?: number
}

export interface SerializedFuelingPlan {
  windows: SerializedFuelingWindow[]
  dailyTotals: {
    calories: number
    carbs: number
    /** Carbohydrate the day calls for that its eating windows cannot hold, already left out of `carbs`. */
    unplacedCarbs?: number
    /** The configured daily need, including `unplacedProtein`. */
    protein: number
    /** Protein that no eating window of the day can hold. */
    unplacedProtein?: number
    /** The configured daily need, including `unplacedFat`. */
    fat: number
    /** Fat that no eating window of the day can hold. */
    unplacedFat?: number
    fluid: number
    sodium: number
    baseCalories: number
    baseCaloriesMode?: 'AUTO' | 'MANUAL_NON_EXERCISE'
    activityCalories: number
    adjustmentCalories: number
    fuelState: number
    /** What decided the fuel state. Plans stored by earlier releases do not have it. */
    fuelStateRule?: FuelStateRule
    /**
     * Total planned training time for the day. Carried explicitly because intra-workout windows are
     * only emitted for sessions that need in-session fuel, so they cannot be summed to recover it.
     */
    trainingHours?: number
    workoutCalories?: {
      title: string
      calories: number
      sourceType?: 'actual' | 'estimated'
    }[]
  }
  notes: string[]
}

/** The day's intensity weighted by duration and sport, or else its hours of endurance training. */
export type FuelStateRule = { basis: 'intensity' | 'volume'; value: number }

import { getCanonicalActivityType } from '../../../app/utils/activity-types'
import { indoorFtpFor } from '../../../shared/indoor-ftp'
import { findSportProfile, sportFamily } from '../../../shared/sport-family'
import { getExerciseCalories } from '../../../shared/workout-energy'
import type { CalorieBreakdown, FuelingProfile } from './types'

/**
 * Energy accounting for a training day.
 *
 * Cycling is costed from power, which is what the rest of the app is built around. Everything else
 * used to be costed the same way - `FTP x IF x duration` - which is meaningless for a treadmill run
 * or a gym session, where the athlete's FTP says nothing about the work performed. Those sports are
 * costed from METs against bodyweight instead.
 */

export type EnergyModel = 'CYCLING' | 'RUN' | 'SWIM' | 'RESISTANCE' | 'LOW_INTENSITY' | 'DEFAULT'

const CYCLING_TYPES = new Set([
  'ride',
  'virtualride',
  'gravelride',
  'mountainbikeride',
  'ebikeride',
  'velomobile',
  'cycling',
  'bike'
])

const RUN_TYPES = new Set(['run', 'virtualrun', 'trailrun', 'treadmill', 'running'])
const SWIM_TYPES = new Set(['swim', 'openwaterswim', 'swimming'])
const LOW_INTENSITY_TYPES = new Set([
  'walk',
  'yoga',
  'hike',
  'active recovery',
  'stretching',
  'mobility',
  // Kept at the cost of the walking that providers used to report it as
  'wheelchair'
])

/**
 * MET cost as a linear function of intensity: `base + slope * intensity`.
 * Ranges are chosen so an easy session and a hard one land either side of the published
 * compendium values for that activity.
 */
const MET_MODELS: Record<Exclude<EnergyModel, 'CYCLING'>, { base: number; slope: number }> = {
  RUN: { base: 6.5, slope: 8.5 },
  SWIM: { base: 5.0, slope: 6.0 },
  RESISTANCE: { base: 3.0, slope: 4.0 },
  LOW_INTENSITY: { base: 2.5, slope: 2.0 },
  DEFAULT: { base: 5.0, slope: 6.0 }
}

export function getEnergyModel(type?: string | null): EnergyModel {
  // Providers and the manual entry spell one sport in several ways, such as `Walking` for `Walk`.
  const canonical = getCanonicalActivityType(String(type || '').trim())
  const normalized = canonical
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, '')

  if (CYCLING_TYPES.has(normalized)) return 'CYCLING'
  if (RUN_TYPES.has(normalized)) return 'RUN'
  if (SWIM_TYPES.has(normalized)) return 'SWIM'

  if (sportFamily(canonical) === 'Strength' || normalized === 'crossfit') return 'RESISTANCE'
  const spaced = canonical.toLowerCase()
  if (LOW_INTENSITY_TYPES.has(normalized) || LOW_INTENSITY_TYPES.has(spaced)) {
    return 'LOW_INTENSITY'
  }

  return 'DEFAULT'
}

/** What has to be read of the sport profiles to know the FTP of a session. */
export const FUELING_SPORT_SETTINGS_SELECT = {
  id: true,
  createdAt: true,
  isDefault: true,
  types: true,
  ftp: true,
  lthr: true,
  indoorFtp: true
} as const

/** The FTP that a session of this type is ridden with: indoors it can differ from the general one. */
export function fuelingFtpFor(
  type: string | null | undefined,
  generalFtp: number,
  sportSettings?: FuelingProfile['sportSettings'] | null
): number {
  return indoorFtpFor(type, findSportProfile(sportSettings ?? [], type)) ?? generalFtp
}

export function calculateMacroTargetCalories(carbs: number, protein: number, fat: number): number {
  return Math.round(carbs * 4 + protein * 4 + fat * 9)
}

/**
 * Estimates the energy cost of one session when no measured value is available.
 */
export function estimateWorkoutCalories(
  profile: Pick<FuelingProfile, 'ftp' | 'weight' | 'sportSettings'>,
  workout: { type?: string | null; intensity?: number | null; durationHours?: number | null }
): number {
  const durationHours = Number(workout.durationHours || 0)
  if (durationHours <= 0) return 0

  const intensity = Number(workout.intensity) > 0 ? Number(workout.intensity) : 0.65
  const model = getEnergyModel(workout.type)

  const ftp = fuelingFtpFor(workout.type, profile.ftp, profile.sportSettings)

  // Without an FTP there is no power to estimate from, so a ride is costed from METs too.
  if (model === 'CYCLING' && ftp > 0) {
    // Mechanical work in kJ. At roughly 25% gross efficiency and 4.184 kJ per kcal the two
    // conversions very nearly cancel, so kJ is used directly as kcal - the convention the rest of
    // the app already assumes for cycling.
    const avgPower = ftp * intensity
    return Math.round(avgPower * durationHours * 3.6)
  }

  const met = MET_MODELS[model === 'CYCLING' ? 'DEFAULT' : model]
  const weight = profile.weight > 0 ? profile.weight : 75
  return Math.round((met.base + met.slope * intensity) * weight * durationHours)
}

/** Far above what anyone can burn, so only a broken recording has more. */
const MAX_KCAL_PER_HOUR = 2000

/**
 * The recorded energy of a session, or 0 when there is none to go by: it was only planned, or the
 * recording says nothing, or something impossible. An estimate takes its place then.
 */
export function recordedWorkoutCalories(
  workout: Parameters<typeof getExerciseCalories>[0] & { durationHours?: number | null }
): number {
  if (String(workout.source || '').toLowerCase() === 'planned') return 0
  const kcal = getExerciseCalories(workout)
  return kcal <= MAX_KCAL_PER_HOUR * Number(workout.durationHours || 0) ? kcal : 0
}

export function calculateDailyCalorieBreakdown(
  profile: FuelingProfile,
  workouts: any[]
): CalorieBreakdown {
  const ACTIVITY_MULTIPLIERS: Record<string, number> = {
    SEDENTARY: 1.2,
    LIGHTLY_ACTIVE: 1.375,
    ACTIVE: 1.55,
    MODERATELY_ACTIVE: 1.725,
    VERY_ACTIVE: 1.9,
    EXTRA_ACTIVE: 2.1
  }

  const baseCaloriesMode =
    profile.baseCaloriesMode === 'MANUAL_NON_EXERCISE' ? 'MANUAL_NON_EXERCISE' : 'AUTO'
  const multiplier = ACTIVITY_MULTIPLIERS[profile.activityLevel || 'ACTIVE'] || 1.55
  const autoBaseCalories = Math.round((profile.bmr || 1600) * multiplier)
  const manualBaseCalories = Math.round(profile.nonExerciseBaseCalories || 0)
  const baseCalories =
    baseCaloriesMode === 'MANUAL_NON_EXERCISE' && manualBaseCalories > 0
      ? manualBaseCalories
      : autoBaseCalories

  let activityCalories = 0
  const workoutDetails: CalorieBreakdown['workouts'] = []

  for (const w of workouts) {
    if (w.type !== 'Rest' && w.durationHours > 0) {
      const estimatedCost = estimateWorkoutCalories(profile, w)
      const loggedCost = recordedWorkoutCalories(w)
      const hasActual = loggedCost > 0
      const cost = Math.round(hasActual ? loggedCost : estimatedCost)

      activityCalories += cost
      workoutDetails.push({
        title: w.title || 'Workout',
        calories: cost,
        intensity: w.intensity,
        durationHours: w.durationHours,
        sourceType: hasActual ? 'actual' : 'estimated'
      })
    }
  }

  const subtotalCalories = baseCalories + activityCalories
  const adjustmentCalories = Math.round(
    subtotalCalories * ((profile.targetAdjustmentPercent || 0) / 100)
  )
  const totalTarget = subtotalCalories + adjustmentCalories

  return {
    baseCalories,
    baseCaloriesMode,
    activityCalories,
    adjustmentCalories,
    totalTarget,
    workouts: workoutDetails
  }
}

import { adaptiveSport } from './adaptive-sports'
import { isWholeSession, sportFamily } from './sport-family'

/** Shared by the server and the pages: how stored cadence is read and labelled. */

export function getWorkoutFamily(workoutType: string | null | undefined) {
  const lower = String(workoutType || '').toLowerCase()
  if (/motor|horse/.test(lower) || adaptiveSport(lower) || isWholeSession(lower)) return 'other'
  if (
    ['ride', 'virtualride', 'ebike', 'bike', 'cycling', 'cycle', 'gravel', 'mtb'].some((token) =>
      lower.includes(token)
    )
  ) {
    return 'ride'
  }
  if (sportFamily(workoutType) === 'Run') return 'run'
  if (['gym', 'weighttraining', 'strength', 'crossfit'].some((token) => lower.includes(token))) {
    return 'strength'
  }
  if (['swim', 'ski', 'snowboard', 'row'].some((token) => lower.includes(token))) {
    return 'nonimpact_cardio'
  }
  return 'other'
}

/* -------------------------------------------------------------------------- */
/* Cadence convention (CW-387)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The canonical cadence convention for every AI prompt in this codebase:
 *
 * - running-family workouts are expressed in **steps per minute (`spm`)**;
 * - walks and hikes use a lower cutoff for per-leg recordings;
 * - swims and rowing are expressed in strokes per minute, abbreviated `spm` too;
 * - everything else (cycling and friends) is expressed in **revolutions per
 *   minute (`rpm`)** and is never scaled.
 *
 * Only the helpers below implement that convention, and `formatCadenceWithUnit`
 * is the only thing that ever prints a unit — so a value and its label cannot
 * drift apart the way they did before CW-387 (session line said `spm`, the
 * Interval Breakdown said `rpm` for the same doubled number, and the facts
 * interval rows said `rpm` for the *undoubled* number).
 */
export function isRunningCadenceFamily(workoutType: string | null | undefined): boolean {
  return getWorkoutFamily(workoutType) === 'run'
}

const CANONICAL_RUN_CADENCE_THRESHOLD = 120
const WALK_CADENCE_THRESHOLD = 80

function isWalking(type: string | null | undefined) {
  const family = sportFamily(type)
  return family === 'Walk' || family === 'Hike'
}

/** For an isolated value such as a prescribed target. */
export function toCanonicalCadence(
  cadence: number | null | undefined,
  isRunningFamily: boolean
): number | null | undefined {
  if (!cadence) return cadence
  return isRunningFamily && cadence < CANONICAL_RUN_CADENCE_THRESHOLD ? cadence * 2 : cadence
}

/**
 * Garmin's summaries count both feet, so a walk-heavy run stays as it is. A workout that was made
 * from its file alone counts one foot, which hardly reaches this.
 */
const GARMIN_RUN_CADENCE_THRESHOLD = 100

type CadenceSummary = {
  source?: string | null
  type?: string | null
  averageCadence?: number | null
  maxCadence?: number | null
}

/** Whether the summary values of an activity count one foot (2) or already both (1). */
export function workoutCadenceScale(workout: CadenceSummary, value?: number | null): 1 | 2 {
  const walking = isWalking(workout.type)
  if (walking && workout.source === 'garmin') return 1
  if (!walking && !isRunningCadenceFamily(workout.type)) return 1
  // A maximum below the average: the average counts both feet, the maximum comes from the file.
  if (value && value === workout.maxCadence && value < (workout.averageCadence ?? 0)) return 2
  const threshold = walking
    ? WALK_CADENCE_THRESHOLD
    : workout.source === 'garmin'
      ? GARMIN_RUN_CADENCE_THRESHOLD
      : CANONICAL_RUN_CADENCE_THRESHOLD
  const average = workout.averageCadence || 0
  const peak = workout.maxCadence || 0
  // A stride spike can cross 120. A peak in the running range indicates a walk/run in steps.
  if (average > 0)
    return average < threshold && peak < (walking ? WALK_CADENCE_THRESHOLD : 140) ? 2 : 1
  return peak > 0 && peak < threshold ? 2 : 1
}

export function workoutCadence(workout: CadenceSummary, value: number | null | undefined) {
  return value == null ? value : value * workoutCadenceScale(workout, value)
}

/** Steps and strokes use spm, revolutions use rpm. */
export function resolveCadenceUnit(workoutType: string | null | undefined): 'spm' | 'rpm' {
  const isStroke = /swim|row/i.test(workoutType || '')
  const family = sportFamily(workoutType)
  const isStep = family === 'Run' || family === 'Walk' || family === 'Hike'
  return isStroke || isStep ? 'spm' : 'rpm'
}

/**
 * Render an already-canonical cadence together with the unit its workout family
 * uses. Always pair a value with its label through this helper rather than
 * concatenating a literal `rpm`/`spm`.
 */
export function formatCadenceWithUnit(
  canonicalCadence: number | null | undefined,
  workoutType: string | null | undefined,
  separator = ' '
): string {
  if (canonicalCadence === null || canonicalCadence === undefined) return 'N/A'
  if (!Number.isFinite(canonicalCadence)) return 'N/A'
  return `${Math.round(canonicalCadence)}${separator}${resolveCadenceUnit(workoutType)}`
}

/** FIT samples and laps can be per leg even alongside a Garmin steps/min summary.
 * A long walk can dominate the median. Use the whole series before slicing it. */
export function getCadenceStreamScale(
  values: unknown,
  workoutType: string | null | undefined
): 1 | 2 {
  const walking = isWalking(workoutType)
  if (!Array.isArray(values) || (!walking && !isRunningCadenceFamily(workoutType))) return 1
  const threshold = walking ? WALK_CADENCE_THRESHOLD : CANONICAL_RUN_CADENCE_THRESHOLD
  // Compare the 95th percentile of moving samples with the threshold without sorting.
  let moving = 0
  let below = 0
  for (const sample of values) {
    const value = Number(sample)
    if (!Number.isFinite(value) || value <= 0) continue
    moving++
    if (value < threshold) below++
  }
  return moving > 0 && below * 100 >= moving * 95 ? 2 : 1
}

/**
 * The same factor for the average cadence of the laps. The recording tells it best; without a cadence
 * stream the laps do together, because the one with a walk would look like one leg only.
 */
export function getLapCadenceScale(
  recorded: unknown,
  lapAverages: unknown[],
  workoutType: string | null | undefined
): 1 | 2 {
  const isRecorded = Array.isArray(recorded) && recorded.some((value) => Number(value) > 0)
  return getCadenceStreamScale(isRecorded ? recorded : lapAverages, workoutType)
}

export function toCanonicalCadenceStream<T>(
  values: T[],
  workoutType: string | null | undefined
): T[] {
  if (getCadenceStreamScale(values, workoutType) === 1) return values
  return values.map((value) => (typeof value === 'number' ? ((value * 2) as T) : value))
}

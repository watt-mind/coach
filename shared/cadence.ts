/** Shared by the server and the pages: how stored cadence is read and labelled. */

export function getWorkoutFamily(workoutType: string | null | undefined) {
  const lower = String(workoutType || '').toLowerCase()
  if (/motor|horse/.test(lower)) return 'other'
  if (
    ['ride', 'virtualride', 'ebike', 'bike', 'cycling', 'cycle', 'gravel', 'mtb'].some((token) =>
      lower.includes(token)
    )
  ) {
    return 'ride'
  }
  if (['run', 'trailrun', 'virtualrun', 'treadmill'].some((token) => lower.includes(token))) {
    return 'run'
  }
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

/**
 * Convert a stored cadence value into the canonical convention.
 *
 * Running exports arrive in two different shapes depending on the sync writer:
 *
 * - `server/utils/services/garminService.ts` reads Garmin's
 *   `averageRunCadenceInStepsPerMinute`, which is already both feet (~166);
 * - `strava.ts`, `intervals.ts`, `wahoo.ts` and `fit.ts` store the provider's
 *   `average_cadence` verbatim, and for runs those providers report *one leg*
 *   (~83).
 *
 * There is no provenance flag on the workout row that distinguishes the two, so
 * the magnitude heuristic below is what disambiguates them: a one-legged run
 * cadence lives in ~60-100, an already-doubled one in ~140-200. See the
 * threshold note on {@link CANONICAL_RUN_CADENCE_THRESHOLD}.
 *
 * Applying this twice is not harmful for realistic running cadences (the second
 * pass sees a value >= the threshold and leaves it alone), but callers should
 * still normalise exactly once, at the point where the workout row is turned
 * into prompt data.
 */
export function toCanonicalCadence(
  cadence: number | null | undefined,
  isRunningFamily: boolean,
  source?: string | null
): number | null | undefined {
  if (!cadence) return cadence
  const threshold =
    source === 'garmin' ? GARMIN_RUN_CADENCE_THRESHOLD : CANONICAL_RUN_CADENCE_THRESHOLD
  return isRunningFamily && cadence < threshold ? cadence * 2 : cadence
}

/**
 * Below this, a running cadence is read as one-legged and doubled.
 *
 * Safety review (CW-387): the value has to sit above the fastest realistic
 * one-legged cadence (~110, i.e. a 220 spm sprint) and below the slowest
 * already-doubled running cadence a provider will emit. Steady running is
 * 150-190 spm and even a very slow shuffle is ~140 spm, so 120 clears both
 * sides for *running*. The residual (accepted) risk is a Garmin-sourced "Run"
 * that is mostly walking: walking is ~100-120 spm, so such a session can be
 * reported below the threshold in real spm and would then be doubled. That is
 * rare, only affects sessions whose primary activity is not running, and the
 * alternative -- trusting per-source provenance -- is not reliable either,
 * because Intervals.icu re-syncs Garmin activities and does not document which
 * convention it forwards. Revisit if a provenance flag ever lands on the
 * workout row.
 */
const CANONICAL_RUN_CADENCE_THRESHOLD = 120

/**
 * Garmin's summaries count both feet, so a walk-heavy run stays as it is. A workout that was made
 * from its file alone counts one foot, which hardly reaches this.
 */
const GARMIN_RUN_CADENCE_THRESHOLD = 100

/** `spm` for steps of a run and strokes of a swim or a boat, `rpm` for everything else. */
export function resolveCadenceUnit(workoutType: string | null | undefined): 'spm' | 'rpm' {
  const isStroke = /swim|row/i.test(workoutType || '')
  return isStroke || isRunningCadenceFamily(workoutType) ? 'spm' : 'rpm'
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

/**
 * Factor that puts a whole stored cadence stream into the canonical convention.
 *
 * Decided once per stream, from its median reading: sample by sample, a walk
 * break in a stream already in steps per minute would be doubled.
 */
export function getCadenceStreamScale(
  values: unknown,
  workoutType: string | null | undefined
): 1 | 2 {
  if (!Array.isArray(values) || !isRunningCadenceFamily(workoutType)) return 1
  const readings = values
    .map(Number)
    .filter((value) => value > 0)
    .sort((a, b) => a - b)
  const median = readings[Math.floor(readings.length / 2)]
  return median && toCanonicalCadence(median, true) !== median ? 2 : 1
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

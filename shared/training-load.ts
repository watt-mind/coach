export interface WorkoutLoad {
  tss?: number | null
  trainingLoad?: number | null
  hrLoad?: number | null
  trimp?: number | null
  source?: string | null
  manuallyEditedFields?: string[] | null
  tssEstimate?: number | null
  tssEdited?: boolean
}

/**
 * Whether the athlete entered the stored TSS, so that no calculation may replace it, even a 0. On a
 * workout they created that is any TSS that we did not estimate.
 */
export function hasEditedTss(workout: WorkoutLoad): boolean {
  if (workout.tss == null) return false
  if (workout.tssEdited != null) return workout.tssEdited
  if (workout.manuallyEditedFields?.includes('tss')) return true
  return workout.source === 'manual' && workout.tss !== workout.tssEstimate
}

/** Older projections have no edit information and already treat zero as entered. */
function recordedTss(workout: WorkoutLoad) {
  if (workout.tss !== 0) return workout.tss
  if (
    workout.tssEdited == null &&
    workout.manuallyEditedFields === undefined &&
    workout.tssEstimate === undefined
  )
    return 0
  return hasEditedTss(workout) ? 0 : null
}

/** Only send the edit decision for ambiguous zeros, never the list of edits. */
export function withTssOrigin<T extends WorkoutLoad>(workout: T) {
  const { manuallyEditedFields, tssEstimate, source, ...rest } = workout
  return workout.tss === 0 ? { ...rest, tssEdited: hasEditedTss(workout) } : rest
}

/**
 * The load a completed workout counts with, in the order in which normalizeTSS fills a missing TSS:
 * TSS, the provider's training load, heart rate load, TRIMP. Only an entered zero counts.
 */
export function getStressScore(workout: WorkoutLoad): number {
  const { trainingLoad, hrLoad, trimp } = workout
  return recordedTss(workout) ?? [trainingLoad, hrLoad, trimp].find((load) => load && load > 0) ?? 0
}

/** `getStressScore` for a metric called TSS: null for a workout without any load. */
export function getEffectiveTss(workout: WorkoutLoad): number | null {
  const load = getStressScore(workout)
  return load > 0 ? load : (recordedTss(workout) ?? null)
}

/** The fields `getStressScore` reads, for Prisma selects. */
export const WORKOUT_LOAD_SELECT = {
  source: true,
  manuallyEditedFields: true,
  tssEstimate: true,
  tss: true,
  trainingLoad: true,
  hrLoad: true,
  trimp: true
} as const

/** A load that comes from TRIMP alone keeps its own unit. */
export function getStressScoreUnit(workout: WorkoutLoad): 'TSS' | 'TRIMP' {
  const { trainingLoad, hrLoad } = workout
  return recordedTss(workout) == null && !trainingLoad && !hrLoad && getStressScore(workout) > 0
    ? 'TRIMP'
    : 'TSS'
}

/** What a total labelled TSS adds up: a load from TRIMP alone has another unit and is left out. */
export function getTssLoad(workout: WorkoutLoad): number {
  return getStressScoreUnit(workout) === 'TRIMP' ? 0 : getStressScore(workout)
}

export interface TssSummary {
  total: number
  /** Workouts with a TSS, a recorded 0 included. */
  measured: number
  /** Workouts without any load, whose stress is unknown and not zero. */
  unmeasured: number
}

export function summarizeTss(workouts: WorkoutLoad[]): TssSummary {
  const unmeasured = workouts.filter((workout) => getEffectiveTss(workout) === null).length
  const trimpOnly = workouts.filter((workout) => getStressScoreUnit(workout) === 'TRIMP').length
  return {
    total: workouts.reduce((sum, workout) => sum + getTssLoad(workout), 0),
    measured: workouts.length - unmeasured - trimpOnly,
    unmeasured
  }
}

/** A TSS total for the AI, with the workouts that it does not cover. */
export function describeTss({ total, measured, unmeasured }: TssSummary, unit = ''): string {
  if (unmeasured === 0) return `${Math.round(total)}${unit}`
  const value = measured > 0 ? Math.round(total) : 'unknown'
  return `${value}${unit} (${unmeasured} ${unmeasured === 1 ? 'workout has' : 'workouts have'} no load on record)`
}

/** The load with its unit, such as `85 TSS`, or null when there is none. */
export function formatStressScore(workout: WorkoutLoad): string | null {
  const load = getEffectiveTss(workout)
  return load != null ? `${Math.round(load)} ${getStressScoreUnit(workout)}` : null
}

/** The load under the key that names its unit, for data handed to the AI. */
export function getStressScoreFields(workout: WorkoutLoad) {
  const load = getStressScore(workout)
  return getStressScoreUnit(workout) === 'TRIMP'
    ? { tss: null, trimp: load }
    : { tss: getEffectiveTss(workout) }
}

/** Session-RPE load: effort times minutes. Null without both. */
export function getSessionRpe(rpe: number | null | undefined, durationSec: number): number | null {
  return rpe && durationSec > 0 ? Math.round(rpe * (durationSec / 60)) : null
}

/**
 * Whether there was next to no training for weeks: without load, the short average (ATL) falls to a
 * tenth of the long one (CTL) only after about two and a half weeks. Form is positive then because
 * fitness is being lost, not because the athlete is ready to race.
 */
export function isOutOfTraining(ctl: number, atl: number): boolean {
  return ctl > 0 && atl < ctl * 0.1
}

/**
 * The days that an average over a period counts. Who has been recording for less than the period is
 * averaged over the days since the first recording, at least a week. Rest days after it count.
 */
export function averagedDays(
  firstRecorded: Date | null | undefined,
  end: Date,
  periodDays: number
) {
  if (!firstRecorded) return periodDays
  const knownDays = (end.getTime() - firstRecorded.getTime()) / (24 * 60 * 60 * 1000)
  return Math.min(periodDays, Math.max(7, knownDays))
}

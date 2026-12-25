import { computeStructuredWorkoutMetrics } from './structured-workout-persistence'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { resolveWorkoutTargeting } from '../../trigger/utils/workout-targeting'

type Targeting = Parameters<typeof computeStructuredWorkoutMetrics>[1]

/**
 * The thresholds a stored load may have been calculated with: those of the given users, in that
 * order, and none.
 */
async function targetingsFor(userIds: string[], workoutType: string): Promise<Targeting[]> {
  const settings = await Promise.all(
    [...new Set(userIds)].map((id) => sportSettingsRepository.getForActivityType(id, workoutType))
  )
  return [...settings, null].map((entry: any) => ({
    refs: {
      ftp: Number(entry?.ftp || 0),
      lthr: Number(entry?.lthr || 0),
      maxHr: Number(entry?.maxHr || 0),
      thresholdPace: Number(entry?.thresholdPace || 0)
    },
    fallbackOrder: resolveWorkoutTargeting(entry || {}).targetPolicy
      .fallbackOrder as Targeting['fallbackOrder'],
    workoutType
  }))
}

/**
 * Nothing records whether a load was entered by hand. It counts as calculated when its steps come
 * to it, within rounding. Entering a load by hand leaves the intensity of the steps as it was. So
 * when the stored intensity is not that of the steps either, both were calculated from something
 * else: other thresholds, or the steps before an edit. Without an intensity the load is kept.
 */
function isCalculated(
  load: number,
  intensity: number | null | undefined,
  structure: unknown,
  targetings: Targeting[]
) {
  const metrics = targetings.map((targeting) =>
    computeStructuredWorkoutMetrics(structure, targeting)
  )
  if (metrics.some(({ tss }) => Math.abs(tss - load) <= 1)) return true
  // Steps without targets have no intensity that could contradict the stored one.
  const known = metrics.flatMap(({ workIntensity }) => workIntensity ?? [])
  return (
    Boolean(intensity) &&
    known.length > 0 &&
    known.every((value) => Math.abs(value - intensity!) > 0.011)
  )
}

/** Whether a load is one somebody chose, which scheduling and editing must not replace. */
export async function isHandSetLoad(
  load: number | null | undefined,
  intensity: number | null | undefined,
  structure: unknown,
  workoutType: string,
  userIds: string[]
) {
  if (!load || load <= 0) return false
  return !isCalculated(load, intensity, structure, await targetingsFor(userIds, workoutType))
}

/**
 * The load and intensity of a template after its steps changed, or null when the change does not
 * affect them. A load entered by hand stays.
 */
export async function recalculateTemplateLoad(
  existing: {
    tss?: number | null
    workIntensity?: number | null
    type: string
    structuredWorkout?: unknown
  },
  next: { type: string; structuredWorkout: unknown },
  userIds: string[]
) {
  // The first of each is the owner's, whose thresholds the new load is calculated with.
  const [before, after] = await Promise.all([
    targetingsFor(userIds, existing.type),
    targetingsFor(userIds, next.type)
  ])
  const metrics = computeStructuredWorkoutMetrics(next.structuredWorkout, after[0]!)
  const unchanged = before.every(
    (targeting, index) =>
      computeStructuredWorkoutMetrics(existing.structuredWorkout, targeting).tss ===
      computeStructuredWorkoutMetrics(next.structuredWorkout, after[index]!).tss
  )
  if (unchanged) return null
  const { tss, workIntensity, structuredWorkout } = existing
  if (tss && !isCalculated(tss, workIntensity, structuredWorkout, before)) {
    // The intensity follows the steps, or the kept load would later pass for a calculated one.
    return { tss, workIntensity: metrics.workIntensity }
  }
  return { tss: metrics.tss || null, workIntensity: metrics.workIntensity }
}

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
 * to it, within rounding. A load calculated with thresholds that have changed since, or in another
 * way, therefore counts as entered by hand and is kept.
 */
function isCalculated(load: number, structure: unknown, targetings: Targeting[]) {
  return targetings.some(
    (targeting) => Math.abs(computeStructuredWorkoutMetrics(structure, targeting).tss - load) <= 1
  )
}

/** Whether a load is one somebody chose, which scheduling and editing must not replace. */
export async function isHandSetLoad(
  load: number | null | undefined,
  structure: unknown,
  workoutType: string,
  userIds: string[]
) {
  if (!load || load <= 0) return false
  return !isCalculated(load, structure, await targetingsFor(userIds, workoutType))
}

/**
 * The load and intensity of a template after its steps changed, or null when the stored ones stay:
 * the change does not affect them, or the load was entered by hand.
 */
export async function recalculateTemplateLoad(
  existing: { tss?: number | null; type: string; structuredWorkout?: unknown },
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
  if (existing.tss && !isCalculated(existing.tss, existing.structuredWorkout, before)) return null
  return { tss: metrics.tss || null, workIntensity: metrics.workIntensity }
}

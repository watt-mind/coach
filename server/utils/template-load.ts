import { isDeepStrictEqual } from 'node:util'
import { computeStructuredWorkoutMetrics } from './structured-workout-persistence'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { resolveWorkoutTargeting } from '../../trigger/utils/workout-targeting'

/**
 * Marks a structure whose template has a load that was entered by hand. Its steps can later come to
 * that load by chance, and thresholds change, so the numbers alone do not tell for good.
 */
export function markHandSetLoad(structure: unknown, isHandSet: boolean): any {
  if (!structure || typeof structure !== 'object') return structure
  const { isLoadHandSet: _previous, ...rest } = structure as Record<string, unknown>
  return isHandSet ? { ...rest, isLoadHandSet: true } : rest
}

type TemplateSession = {
  type: string
  durationSec?: number | null
  workIntensity?: number | null
  structuredWorkout?: unknown
}

/**
 * Whether the session of a template was edited between two reads. A load set by hand, a new title or
 * folder do not count: AI results leave those as they are.
 */
export function isTemplateSessionEdited(before: TemplateSession, now: TemplateSession) {
  const session = (template: TemplateSession) => [
    template.type,
    template.durationSec ?? null,
    template.workIntensity ?? null,
    markHandSetLoad(template.structuredWorkout, false) ?? null
  ]
  return !isDeepStrictEqual(session(before), session(now))
}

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
 * Templates without the mark of `markHandSetLoad`: a load counts as calculated when its steps come
 * to it, within rounding. Entering a load by hand leaves the intensity of the steps as it was. So
 * when the stored intensity is not that of the steps either, both were calculated from something
 * else: other thresholds, or the steps before an edit. Without an intensity the load is kept.
 */
function isCalculated(
  load: number,
  intensity: number | null | undefined,
  structure: unknown,
  targetings: Targeting[],
  sessionDurationSec?: number | null
) {
  if ((structure as any)?.isLoadHandSet) return false
  // The load of a strength session used to be that of its sets, whatever its length.
  const metrics = targetings.flatMap((targeting) => [
    computeStructuredWorkoutMetrics(structure, { ...targeting, sessionDurationSec }),
    computeStructuredWorkoutMetrics(structure, targeting)
  ])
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
  userIds: string[],
  sessionDurationSec?: number | null
) {
  if (!load || load <= 0) return false
  const targetings = await targetingsFor(userIds, workoutType)
  return !isCalculated(load, intensity, structure, targetings, sessionDurationSec)
}

/**
 * The load of a template that was set by hand, for writers that replace its steps; else null.
 */
export async function findHandSetLoad(
  template: {
    tss?: number | null
    workIntensity?: number | null
    durationSec?: number | null
    type: string
    structuredWorkout?: unknown
  },
  userIds: string[]
) {
  const { tss, workIntensity, durationSec, type, structuredWorkout } = template
  if (!tss) return null
  const structure = structuredWorkout as any
  // The AI jobs rate strength work at 40 TSS per hour of their own duration estimate, which the
  // metrics of the steps need not come to.
  const isStrength = structure?.exercises?.length || structure?.blocks?.length
  if (
    isStrength &&
    !structure.isLoadHandSet &&
    Math.abs(((durationSec || 0) / 3600) * 40 - tss) <= 1
  )
    return null
  const isHandSet = await isHandSetLoad(tss, workIntensity, structure, type, userIds, durationSec)
  return isHandSet ? tss : null
}

/**
 * A load set by hand after the AI adjusted the steps; null when the old one was calculated. It
 * changes by as much as the calculated load: 100 for a session cut to half would be wrong.
 */
export async function findAdjustedHandSetLoad(
  existing: Parameters<typeof findHandSetLoad>[0],
  adjusted: unknown,
  userIds: string[]
) {
  const load = await findHandSetLoad(existing, userIds)
  if (load === null) return null
  const [targeting] = await targetingsFor(userIds, existing.type)
  const before = computeStructuredWorkoutMetrics(existing.structuredWorkout, targeting!).tss
  const after = computeStructuredWorkoutMetrics(adjusted, targeting!).tss
  return before > 0 && after > 0 ? Math.max(1, Math.round((load * after) / before)) : load
}

/**
 * The load and intensity of a template after its steps changed; `load` is null when the change does
 * not affect them. A load entered by hand stays.
 */
export async function recalculateTemplateLoad(
  existing: {
    tss?: number | null
    workIntensity?: number | null
    durationSec?: number | null
    type: string
    structuredWorkout?: unknown
  },
  next: { type: string; structuredWorkout: unknown; durationSec?: number | null },
  userIds: string[]
) {
  // The first of each is the owner's, whose thresholds the new load is calculated with.
  const [before, after] = await Promise.all([
    targetingsFor(userIds, existing.type),
    targetingsFor(userIds, next.type)
  ])
  const { tss, workIntensity, structuredWorkout, durationSec } = existing
  const ratePrevious = (targeting: Targeting) =>
    computeStructuredWorkoutMetrics(structuredWorkout, {
      ...targeting,
      sessionDurationSec: durationSec
    })
  const rateNext = (targeting: Targeting) =>
    computeStructuredWorkoutMetrics(next.structuredWorkout, {
      ...targeting,
      sessionDurationSec: next.durationSec
    })
  const metrics = rateNext(after[0]!)
  const isHandSet =
    Boolean(tss) && !isCalculated(tss!, workIntensity, structuredWorkout, before, durationSec)
  const unchanged = before.every((targeting, index) => {
    const old = ratePrevious(targeting)
    const now = rateNext(after[index]!)
    return old.tss === now.tss && old.workIntensity === now.workIntensity
  })
  // A template can be without a load that its steps come to.
  if (unchanged && (tss || !metrics.tss)) return { isHandSet, load: null }
  // The intensity follows the steps, also next to a load entered by hand.
  const load = { tss: isHandSet ? tss! : metrics.tss || null, workIntensity: metrics.workIntensity }
  return { isHandSet, load }
}

import { isDeepStrictEqual } from 'node:util'
import {
  computeStructuredWorkoutMetrics,
  hasRenderableStructure
} from './structured-workout-persistence'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { resolveSportLoadTargeting } from './sport-load-targeting'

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

/** A stored load can also come from a release that calculated it without the zones. */
function withoutZones(targeting: Targeting): Targeting {
  const { ftp, lthr, maxHr, thresholdPace } = targeting.refs
  return { ...targeting, refs: { ftp, lthr, maxHr, thresholdPace } }
}

/**
 * The thresholds a stored load may have been calculated with: those of the given users, in that
 * order, with and without their zones, and none.
 */
async function targetingsFor(userIds: string[], workoutType: string): Promise<Targeting[]> {
  const settings = await Promise.all(
    [...new Set(userIds)].map((id) => sportSettingsRepository.getForActivityType(id, workoutType))
  )
  return [...settings, null].flatMap((entry: any) => {
    const targeting = { ...resolveSportLoadTargeting(entry), workoutType }
    return entry ? [targeting, withoutZones(targeting)] : [targeting]
  })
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

type LoadedSession = {
  tss?: number | null
  workIntensity?: number | null
  durationSec?: number | null
  structuredWorkout?: unknown
  /** The event on Intervals.icu, for a planned workout. */
  rawJson?: unknown
}

function handSetLoadOf(session: LoadedSession, targetings: Targeting[]) {
  const { tss, workIntensity, durationSec, structuredWorkout } = session
  if (!tss) return null
  // Intervals.icu calculates this one from the steps, in its own way.
  const remoteLoad = Number((session.rawJson as any)?.icu_training_load)
  if (remoteLoad > 0 && Math.abs(remoteLoad - tss) <= 0.1) return null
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
  const isHandSet = tss > 0 && !isCalculated(tss, workIntensity, structure, targetings, durationSec)
  return isHandSet ? tss : null
}

/**
 * The load of a template that was set by hand, for writers that replace its steps; else null.
 */
export async function findHandSetLoad(
  template: LoadedSession & { type: string },
  userIds: string[]
) {
  if (!template.tss) return null
  return handSetLoadOf(template, await targetingsFor(userIds, template.type))
}

function scaleLoad(load: number, before: unknown, after: unknown, targeting: Targeting) {
  const old = computeStructuredWorkoutMetrics(before, targeting).tss
  const now = computeStructuredWorkoutMetrics(after, targeting).tss
  return old > 0 && now > 0 ? Math.max(1, Math.round((load * now) / old)) : load
}

/**
 * The load of a planned session after its steps were edited, when it was set by hand; else null. An
 * edit by the athlete keeps it, one by the AI changes it by as much as the calculated load. A load
 * planned before there were steps is an estimate, which the first steps replace.
 */
export function findEditedSessionLoad(
  previous: LoadedSession | null | undefined,
  next: unknown,
  targeting: Targeting,
  mode: 'keep' | 'scale'
) {
  if (!previous?.tss || !hasRenderableStructure(previous.structuredWorkout)) return null
  const load = handSetLoadOf(previous, [
    targeting,
    withoutZones(targeting),
    { ...targeting, refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 } }
  ])
  if (load === null || mode === 'keep') return load
  return scaleLoad(load, previous.structuredWorkout, next, targeting)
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
  return scaleLoad(load, existing.structuredWorkout, adjusted, targeting!)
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

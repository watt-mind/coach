import { isDeepStrictEqual } from 'node:util'
import {
  computeStructuredWorkoutMetrics,
  hasRenderableStructure
} from './structured-workout-persistence'
import {
  getTargetMidpoint,
  markImportedLengths,
  splitPaceTarget,
  targetDistanceStepSeconds
} from '../../shared/planned-step-distance'
import { sportFamily } from '../../shared/sport-family'
import { normalizeWorkoutSport } from '../../shared/workout-support-matrix'
import { withIndoorFtp } from '../../shared/indoor-ftp'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { resolveSportLoadTargeting } from './sport-load-targeting'

/**
 * Marks a structure whose template has a load that was entered by hand. Its steps can later come to
 * that load by chance, and thresholds change, so the numbers alone do not tell for good.
 */
export function markHandSetLoad(structure: unknown, isHandSet: boolean): any {
  if (!structure || typeof structure !== 'object') return structure
  const {
    isLoadHandSet: _previous,
    loadRating: _rating,
    ...rest
  } = structure as Record<string, unknown>
  return isHandSet ? { ...rest, isLoadHandSet: true } : rest
}

export const hasHandSetMark = (structure: unknown) => Boolean((structure as any)?.isLoadHandSet)

/**
 * Marks a load that the athlete gave for a session without steps, in its `rawJson`: there is no
 * structure to mark yet. It counts only while the session has this very load.
 */
export const enteredLoadMark = (load: number) => ({ coachWattsEnteredLoad: load })

export const enteredLoadOf = (rawJson: unknown): number | undefined =>
  (rawJson as any)?.coachWattsEnteredLoad

/** What a copy of a session needs, so that the load the athlete gave it stays theirs. */
export const copiedEnteredLoad = (session: { tss?: number | null; rawJson?: unknown }) =>
  session.tss != null && enteredLoadOf(session.rawJson) === session.tss ? session.tss : undefined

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
 * The metrics as calculated before CW-1435: a target across zones counted as the zone in its middle,
 * the last power zone up to its placeholder limit, a swim without a pace of its own had no intensity,
 * and the send-off of a set of several swims was not read.
 */
function computeFormerMetrics(structure: unknown, targeting: Targeting) {
  const steps = (structure as any)?.steps
  if (!Array.isArray(steps)) return null
  const isSwim = normalizeWorkoutSport(targeting.workoutType) === 'swim'

  const formerTarget = (target: any) => {
    const isZone = String(target?.units || '')
      .toLowerCase()
      .includes('zone')
    const middle = isZone && target.range ? getTargetMidpoint(target) : null
    return middle === null ? target : { ...target, range: undefined, value: middle }
  }
  const formerStep = (step: any): any => {
    if (!step || typeof step !== 'object') return step
    const { cssPercent: _css, ...former } = step
    for (const metric of ['power', 'heartRate', 'pace']) {
      if (former[metric]) former[metric] = formerTarget(former[metric])
    }
    if (step.steps?.length) {
      if (step.steps.length > 1) delete former.sendoffSeconds
      return { ...former, steps: step.steps.map(formerStep) }
    }
    if (isSwim && splitPaceTarget(former)) {
      // The split gave the time of the swim, but no intensity.
      const seconds = targetDistanceStepSeconds(former, targeting)
      delete former.targetSplit
      if (seconds) {
        delete former.distance
        former.durationSeconds = seconds
      }
    }
    return former
  }

  const { powerZones } = targeting.refs as { powerZones?: unknown[] }
  // An empty zone at the end leaves the one before it without a cap.
  const refs = { ...targeting.refs, ...(powerZones?.length && { powerZones: [...powerZones, {}] }) }
  const family = sportFamily(targeting.workoutType)
  // Walks and hikes used the running defaults for untargeted work, warm-ups and recovery.
  const workoutType = family === 'Walk' || family === 'Hike' ? 'Run' : targeting.workoutType
  const marked = markImportedLengths(structure as any)
  return computeStructuredWorkoutMetrics(
    { ...marked, steps: marked.steps.map(formerStep) },
    { ...targeting, refs, workoutType, asBefore: true }
  )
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
    const targeting = {
      ...resolveSportLoadTargeting(withIndoorFtp(entry, workoutType)),
      workoutType
    }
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
  if (hasHandSetMark(structure)) return false
  // A planned workout says what was last calculated for it.
  const rated = (structure as any)?.loadRating?.tss
  if (typeof rated === 'number') return Math.abs(rated - load) < 0.5
  // The load of a strength session used to be that of its sets, whatever its length.
  const metrics = targetings.flatMap((targeting) =>
    [
      computeStructuredWorkoutMetrics(structure, { ...targeting, sessionDurationSec }),
      computeStructuredWorkoutMetrics(structure, targeting),
      computeStructuredWorkoutMetrics(structure, {
        ...targeting,
        sessionDurationSec,
        asBefore: true
      }),
      computeStructuredWorkoutMetrics(structure, { ...targeting, asBefore: true }),
      computeFormerMetrics(structure, targeting) ?? []
    ].flat()
  )
  if (metrics.some(({ tss }) => Math.abs(tss - load) <= 1)) return true
  // A changed threshold need not reproduce the original intensity. A calculated load still
  // agrees with that stored intensity and the duration of the steps, to two decimal places.
  // The duration of steps by distance depends on the thresholds as well.
  const durations = [sessionDurationSec, metrics[0]?.durationSec].filter(Number) as number[]
  const variesWithProfile = metrics.some(({ tss }) => tss !== metrics[0]?.tss)
  if (variesWithProfile && durations.length && intensity) {
    return durations.some(
      (duration) => Math.abs(Math.sqrt((36 * load) / duration) - intensity) <= 0.011
    )
  }
  // Steps without targets have no intensity that could contradict the stored one.
  const known = metrics.flatMap(({ workIntensity }) => workIntensity ?? [])
  return (
    Boolean(intensity) &&
    known.length > 0 &&
    known.every((value) => Math.abs(value - intensity!) > 0.011)
  )
}

/** A zero is only somebody's choice when it is marked as one; else it stands for no load. */
export const isZeroLoadHandSet = (load: number | null | undefined, structure: unknown) =>
  load === 0 && hasHandSetMark(structure)

async function sessionTargetings(structure: unknown, workoutType: string, userIds: string[]) {
  const targetings = await targetingsFor(userIds, workoutType)
  const snapshot = (structure as any)?.zoneProfileSnapshot
  if (snapshot) {
    const { refs } = resolveSportLoadTargeting({
      ftp: snapshot.power?.thresholdWatts,
      lthr: snapshot.heartRate?.thresholdBpm,
      thresholdPace: snapshot.pace?.thresholdMps,
      powerZones: snapshot.power?.ranges,
      hrZones: snapshot.heartRate?.ranges,
      paceZones: snapshot.pace?.ranges
    })
    targetings.push({ ...targetings[0]!, refs })
  }
  return targetings
}

/** Classify the original steps while they still match the stored load. */
export async function legacySessionLoad(
  session: LoadedSession & { type: string; tss: number },
  userId: string
) {
  const { tss, workIntensity, structuredWorkout, durationSec } = session
  const targetings = await sessionTargetings(structuredWorkout, session.type, [userId])
  if (!isCalculated(tss, workIntensity, structuredWorkout, targetings, durationSec)) {
    return { isLoadHandSet: true }
  }
  const { ftp, lthr, maxHr, thresholdPace } = targetings[0]!.refs
  return { loadRating: { tss, refs: { ftp, lthr, maxHr, thresholdPace } } }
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
  if (!load || load <= 0) return isZeroLoadHandSet(load, structure)
  const targetings = await sessionTargetings(structure, workoutType, userIds)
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
  if (!tss) return isZeroLoadHandSet(tss, structuredWorkout) ? 0 : null
  // Also when it equals what Intervals.icu had calculated: the athlete can choose that number.
  if (tss > 0 && hasHandSetMark(structuredWorkout)) return tss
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
    typeof structure.loadRating?.tss !== 'number' &&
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
  return handSetLoadOf(template, await targetingsFor(userIds, template.type))
}

function scaleLoad(load: number, before: unknown, after: unknown, targeting: Targeting) {
  if (load === 0) return 0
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
  if (previous?.tss == null || !hasRenderableStructure(previous.structuredWorkout)) return null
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
  const isHandSet = tss
    ? !isCalculated(tss, workIntensity, structuredWorkout, before, durationSec)
    : isZeroLoadHandSet(tss, structuredWorkout)
  const unchanged = before.every((targeting, index) => {
    const old = ratePrevious(targeting)
    const now = rateNext(after[index]!)
    return old.tss === now.tss && old.workIntensity === now.workIntensity
  })
  // A template can be without a load that its steps come to.
  if (unchanged && (tss || isHandSet || !metrics.tss)) return { isHandSet, load: null }
  // The intensity follows the steps, also next to a load entered by hand.
  const load = { tss: isHandSet ? tss! : metrics.tss || null, workIntensity: metrics.workIntensity }
  return { isHandSet, load }
}

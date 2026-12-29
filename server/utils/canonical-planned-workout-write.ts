import { isDeepStrictEqual } from 'node:util'
import { readPlannedSteps } from '../../shared/planned-step-reading'
import { listRepeatedLeafSteps } from '../../shared/planned-step-traversal'
import { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { prisma } from './db'
import {
  buildPublishedEventFields,
  buildStructureEditFields,
  buildStructurePublishFields,
  computeStructuredWorkoutHash,
  CONFLICT_CLOSED,
  durationMatches,
  getStructuredWorkoutStepDurationSec,
  hasStructuredWorkoutContent,
  shouldAcceptRemoteStructure
} from './planned-workout-structure-sync'
import {
  computeStructuredWorkoutMetrics,
  getPendingSyncStatus,
  hasRenderableStructure,
  hasUnratedSteps
} from './structured-workout-persistence'
import { discardAdherenceIfReplanned } from './outdated-adherence'
import { cleanIntervalsDescription, normalizeIntervalsSportType } from './intervals'
import { buildIntervalsSyncPayload } from './planned-workout-sync-payload'
import { DEFAULT_WORKOUT_START_TIME } from './nutrition-domain/workout'
import { nameStepsOutOfRange } from './step-issue-message'
import { resolveSportLoadTargeting, type LoadRefs } from './sport-load-targeting'
import {
  enteredLoadMark,
  enteredLoadOf,
  findEditedSessionLoad,
  hasHandSetMark,
  markHandSetLoad
} from './template-load'
import { reopenIfSkipped, trainingWeekAfterMove } from './planned-workout-move'
import { markSkippedBeforeDone, wasSkippedBeforeDone } from './planned-workout-completion'
import { PUBLISHED_EVENT_TARGETS } from './published-event'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'
import { markImportedLengths, prescribedStepLength } from '../../shared/planned-step-distance'
import { expandWallRests } from '../../shared/planned-wall-rests'
import { isAbsolutePaceUnit } from '../../shared/pace-units'
import { sportFamily } from '../../shared/sport-family'
import { namedWorkoutSport } from '../../shared/workout-support-matrix'
import { withIndoorFtp } from '../../shared/indoor-ftp'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot,
  isCanonicalStructuredWorkout,
  paceTargetToCanonical,
  validateStructuredWorkoutLimits,
  type StructureSource,
  type ZoneProfileSnapshot
} from '../../shared/structured-workout-contract'
import { validateCanonicalSemantics } from '../../shared/workout-canonical-validation'
import { supersedeActiveStructureGenerationRuns } from './structure-generation-run'

type WriteSource = Extract<
  StructureSource,
  'AI_GENERATION' | 'MANUAL_EDIT' | 'INTERVALS_IMPORT' | 'TEMPLATE'
>
type DbClient = Prisma.TransactionClient | typeof prisma

export type CanonicalWriteOptions = {
  source: WriteSource
  sourceRating?: ReturnType<typeof sourceRating>
  structure: unknown
  syncStatus?: string | null
  zoneProfileSnapshot?: ZoneProfileSnapshot
  refs?: LoadRefs
  fallbackOrder?: Array<'power' | 'heartRate' | 'pace' | 'rpe'>
  preservePlannedDuration?: number | null
  /** Sport of the workout. Runs get a distance from their pace targets. */
  workoutType?: string | null
  extra?: Record<string, unknown>
  /** Skip diagnostics rejection for message-only or partial envelope updates. */
  allowDiagnostics?: boolean
  incrementRevision?: boolean
}

function mapEditSource(source: WriteSource) {
  if (source === 'INTERVALS_IMPORT') return 'REMOTE_IMPORT' as const
  if (source === 'AI_GENERATION') return 'AI' as const
  return 'USER' as const
}

function metricsContext(options: CanonicalWriteOptions) {
  return {
    refs: options.refs || { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
    fallbackOrder: options.fallbackOrder || ['power', 'heartRate', 'pace', 'rpe'],
    workoutType: options.workoutType
  } satisfies Parameters<typeof computeStructuredWorkoutMetrics>[1]
}

function computeMetrics(structure: unknown, options: CanonicalWriteOptions, assumeSpeed = false) {
  return computeStructuredWorkoutMetrics(structure, {
    ...metricsContext(options),
    sourceRating: options.sourceRating,
    sessionDurationSec: options.preservePlannedDuration,
    assumeSpeed
  })
}

function explicitMeters(structure: unknown, type?: string | null) {
  const steps = markImportedLengths(structure as { steps?: unknown })?.steps
  if (!Array.isArray(steps)) return 0
  return Math.round(
    listRepeatedLeafSteps({ steps }).reduce((sum, { step, reps }) => {
      const length = prescribedStepLength(step, type)
      return length.type === 'distance' ? sum + length.value * reps : sum
    }, 0)
  )
}

/** Builds the Prisma update payload for a canonical structure write. */
export function buildCanonicalPlannedWorkoutWriteData(options: CanonicalWriteOptions) {
  // This mark says nothing about a new session; the writers below set it where it applies.
  const canonical = adaptStructuredWorkout(markHandSetLoad(options.structure, false), {
    source: options.source,
    zoneProfileSnapshot: options.zoneProfileSnapshot || createZoneProfileSnapshot({})
  })
  if (!canonical) throw createError({ statusCode: 400, message: 'Invalid structured workout' })
  const limitIssues = validateStructuredWorkoutLimits(canonical)
  const semanticIssues =
    options.source === 'AI_GENERATION' || options.source === 'MANUAL_EDIT'
      ? nameStepsOutOfRange(canonical, validateCanonicalSemantics(canonical, options.workoutType))
      : []
  const issues = [
    ...limitIssues,
    ...semanticIssues,
    ...(options.allowDiagnostics ? [] : canonical.diagnostics || [])
  ]
  if (issues.length) {
    throw createError({ statusCode: 422, message: issues[0]!.message, data: { issues } })
  }
  const metrics = computeMetrics(canonical, options)
  if (options.source !== 'INTERVALS_IMPORT') {
    const { ftp, lthr, maxHr, thresholdPace } = metricsContext(options).refs
    Object.assign(canonical, {
      loadRating: { tss: metrics.tss, refs: { ftp, lthr, maxHr, thresholdPace } }
    })
  }
  const editSource = mapEditSource(options.source)
  const data: Record<string, unknown> = {
    ...buildStructureEditFields(canonical, editSource),
    ...(options.incrementRevision !== false ? { structureRevision: { increment: 1 } } : {}),
    durationSec: options.preservePlannedDuration || metrics.durationSec || undefined,
    distanceMeters: metrics.distanceMeters || undefined,
    tss: metrics.tss > 0 ? metrics.tss : null,
    // Without one, that of the replaced steps must not stay.
    workIntensity: metrics.workIntensity || null,
    syncStatus:
      options.source === 'INTERVALS_IMPORT' ? 'SYNCED' : getPendingSyncStatus(options.syncStatus),
    syncError: null,
    ...(options.extra || {})
  }
  return { canonical, metrics, data }
}

/** Canonical fields for accepted Intervals import create/update paths. */
export function buildRemoteImportAcceptedWriteData(options: {
  structure: unknown
  zoneProfileSnapshot?: ZoneProfileSnapshot
  sportSettings?: any
  preservePlannedDuration?: number | null
  seenAt?: Date
  allowDiagnostics?: boolean
  incrementRevision?: boolean
  workoutType?: string | null
}) {
  const sportSettings = withIndoorFtp(options.sportSettings, options.workoutType)
  const { refs, fallbackOrder } = resolveSportLoadTargeting(sportSettings)
  const seenAt = options.seenAt || new Date()
  const result = buildCanonicalPlannedWorkoutWriteData({
    source: 'INTERVALS_IMPORT',
    structure: options.structure,
    zoneProfileSnapshot: options.zoneProfileSnapshot,
    refs,
    fallbackOrder,
    preservePlannedDuration: options.preservePlannedDuration,
    allowDiagnostics: options.allowDiagnostics ?? true,
    incrementRevision: options.incrementRevision ?? true,
    syncStatus: 'SYNCED',
    workoutType: options.workoutType,
    extra: { lastRemoteStructureSeenAt: seenAt }
  })
  return {
    ...result,
    data: {
      ...result.data,
      remoteStructureHash: computeStructuredWorkoutHash(result.canonical)
    }
  }
}

/** Use the last rating before the original snapshot when the receiver lacks a threshold. */
export function sourceRating(source: any) {
  const { tss, workIntensity } = source
  if (!(Number.isFinite(tss) && tss > 0)) {
    return undefined
  }
  const snapshot = source.structuredWorkout?.zoneProfileSnapshot
  const rated = source.structuredWorkout?.loadRating?.refs
  const { refs } = resolveSportLoadTargeting({
    ftp: rated?.ftp || snapshot?.power?.thresholdWatts,
    lthr: rated?.lthr || snapshot?.heartRate?.thresholdBpm,
    maxHr: rated?.maxHr,
    thresholdPace: rated?.thresholdPace || snapshot?.pace?.thresholdMps
  })
  return {
    tss,
    workIntensity: Number.isFinite(workIntensity) && workIntensity > 0 ? workIntensity : null,
    refs
  }
}

const RATED_METRICS = ['power', 'heartRate', 'pace'] as const

type SessionContext = { workoutType?: string | null; refs: LoadRefs }

function ratedSteps(structure: any, { workoutType, refs }: SessionContext) {
  if (!Array.isArray(structure?.steps)) return null
  // The editor writes the rest of a swim as a step of its own.
  const steps = expandWallRests(readPlannedSteps(structure.steps), {
    thresholdPace: refs.thresholdPace
  })
  return listRepeatedLeafSteps({ steps }).map(({ step, reps }) => {
    const hasTarget = RATED_METRICS.some((metric) => step[metric]) || step.rpe != null
    const { type, value } = prescribedStepLength(step, workoutType)
    return {
      step,
      seconds: type === 'time' ? value : 0,
      length: {
        reps,
        distance: type === 'distance' ? value : null,
        rpe: step.rpe ?? null,
        cssPercent: step.cssPercent ?? null,
        split: step.targetSplit ?? null,
        // Without a target the type gives the intensity.
        type: hasTarget ? null : (step.type ?? null)
      }
    }
  })
}

/** Whether two values are the same once written: whole watts, beats, percent and seconds of pace. */
function isSameWritten(a: unknown, b: unknown, isSpeed: boolean, meters: number) {
  if (typeof a !== 'number' || typeof b !== 'number') return (a ?? null) === (b ?? null)
  if (a === b) return true
  if (isSpeed) {
    // Written in whole seconds per km, per 500 m for a rower and per 100 m in a pool.
    return a > 0 && b > 0 && Math.abs(meters / a - meters / b) <= 0.51
  }
  return Math.abs(a - b) <= (Math.max(a, b) > 3 ? 0.51 : 0.0051)
}

function isSameTarget(before: any, after: any, meters: number) {
  if (!before || !after) return !before && !after
  const units = (target: any) => String(target.units ?? '').toLowerCase()
  if (units(before) !== units(after)) return false
  if ((before.zone ?? null) !== (after.zone ?? null)) return false
  if (Boolean(before.ramp) !== Boolean(after.ramp)) return false
  const isSpeed = isAbsolutePaceUnit(units(before))
  const start = (target: any) => target.range?.start ?? target.value
  const end = (target: any) => target.range?.end ?? target.value
  return (
    isSameWritten(start(before), start(after), isSpeed, meters) &&
    isSameWritten(end(before), end(after), isSpeed, meters)
  )
}

/** The target that rates a step with several. A step that names none goes by the profile. */
function hasSamePrimaryTarget(before: any, after: any) {
  const isRatedByOne = RATED_METRICS.filter((metric) => before[metric]).length < 2
  return (
    isRatedByOne ||
    !before.primaryTarget ||
    !after.primaryTarget ||
    before.primaryTarget === after.primaryTarget
  )
}

/** Whether an edit left everything that the load depends on, apart from rounding in the text. */
function hasSameRatedSteps(before: unknown, after: unknown, context: SessionContext) {
  const sport = sportFamily(context.workoutType)
  const paceMeters = sport === 'Swim' ? 100 : sport === 'Rowing' ? 500 : 1000
  const [old, now] = [ratedSteps(before, context), ratedSteps(after, context)]
  return (
    old !== null &&
    old.length === now?.length &&
    old.every(
      ({ step, length, seconds }, index) =>
        isDeepStrictEqual(length, now[index]!.length) &&
        // The rest up to a send-off depends on the time of the swim, which is rounded.
        Math.abs(seconds - now[index]!.seconds) <= (step.type === 'Rest' ? 1 : 0) &&
        RATED_METRICS.every((metric) =>
          isSameTarget(step[metric], now[index]!.step[metric], paceMeters)
        ) &&
        hasSamePrimaryTarget(step, now[index]!.step)
    )
  )
}

/** Whether the athlete still has the thresholds that the stored load was calculated with. */
function hasSameThresholds(structure: any, refs: LoadRefs) {
  const snapshot = structure?.zoneProfileSnapshot
  const rated =
    structure?.loadRating?.refs ??
    (snapshot && {
      ftp: snapshot.power?.thresholdWatts,
      lthr: snapshot.heartRate?.thresholdBpm,
      thresholdPace: snapshot.pace?.thresholdMps
    })
  if (!rated) return true
  if (rated.maxHr != null && rated.maxHr !== refs.maxHr) return false
  return (['ftp', 'lthr', 'thresholdPace'] as const).every(
    (field) => (rated[field] || 0) === (refs[field] || 0)
  )
}

/** A saved relative pace includes the speed of the author. Resolve it for the new calendar. */
export function scheduledStructure(structure: unknown, settings: any) {
  if (!isCanonicalStructuredWorkout(structure) || !Array.isArray(structure.steps)) return structure
  const snapshot = createZoneProfileSnapshot(settings)
  const schedule = (step: any): any => {
    if (!step || typeof step !== 'object') return step
    const copy = { ...step }
    if (Array.isArray(step.steps)) copy.steps = step.steps.map(schedule)
    const pace = step.pace
    const share = pace?.relativeToThreshold
    const prescription =
      pace?.kind === 'relative' && share
        ? {
            units: 'Pace',
            ...(share.min === share.max
              ? { value: share.min }
              : { range: { start: share.min, end: share.max } })
          }
        : pace?.kind === 'zone' && pace.zone
          ? { units: 'pace_zone', value: pace.zone }
          : null
    if (prescription) {
      const { target } = paceTargetToCanonical(prescription, snapshot)
      if (target) {
        copy.pace = { ...pace, ...target }
        delete copy.pace.value
      } else {
        const { rangeMps: _speed, range: _range, value: _value, ...relative } = pace
        copy.pace = { ...relative, ...prescription }
      }
    }
    return copy
  }
  return { ...structure, steps: structure.steps.map(schedule), zoneProfileSnapshot: snapshot }
}

/** Canonical fields when scheduling/copying template workouts. */
export function buildTemplateStructureWriteData(options: {
  sourceRating?: ReturnType<typeof sourceRating>
  structure: unknown
  sportSettings?: any
  preservePlannedDuration?: number | null
  allowDiagnostics?: boolean
  syncStatus?: string | null
  workoutType?: string | null
}) {
  const sportSettings = withIndoorFtp(options.sportSettings, options.workoutType)
  const { refs, fallbackOrder } = resolveSportLoadTargeting(sportSettings)
  const result = buildCanonicalPlannedWorkoutWriteData({
    source: 'TEMPLATE',
    sourceRating: options.sourceRating,
    structure: options.structure,
    zoneProfileSnapshot: createZoneProfileSnapshot(sportSettings || {}),
    refs,
    fallbackOrder,
    preservePlannedDuration: options.preservePlannedDuration,
    allowDiagnostics: options.allowDiagnostics ?? true,
    incrementRevision: false,
    syncStatus: options.syncStatus ?? 'LOCAL_ONLY',
    workoutType: options.workoutType
  })
  // Templates store no distance other than their structure's.
  result.data.distanceMeters ??= null
  return result
}

type RemoteEvent = Record<string, any> | null | undefined

const EVENT_VALUES = {
  start: (event: RemoteEvent) => event?.start_date_local,
  name: (event: RemoteEvent) => event?.name,
  type: (event: RemoteEvent) => event?.type,
  category: (event: RemoteEvent) => event?.category,
  description: (event: RemoteEvent) => event?.description,
  duration: (event: RemoteEvent) => event?.duration ?? event?.moving_time,
  distance: (event: RemoteEvent) => event?.distance ?? event?.icu_distance,
  load: (event: RemoteEvent) => event?.tss ?? event?.icu_training_load,
  intensity: (event: RemoteEvent) => event?.icu_intensity
}
type EventValue = keyof typeof EVENT_VALUES

/** The columns that each value of an event is saved in. */
const COLUMNS_OF_VALUE: Record<EventValue, string[]> = {
  start: ['date', 'startTime'],
  name: ['title'],
  type: ['type'],
  category: ['category'],
  description: ['description', 'managedBy'],
  duration: ['durationSec'],
  distance: ['distanceMeters'],
  load: ['tss'],
  intensity: ['workIntensity']
}

const comparable = (value: unknown) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || null : (value ?? null)

/** Whether a value is as the last import saw it. One that the answer leaves out proves no change. */
function isSameValue(previous: RemoteEvent, event: RemoteEvent, value: EventValue) {
  const read = EVENT_VALUES[value]
  return read(event) === undefined || comparable(read(previous)) === comparable(read(event))
}

/** When an event last changed, in milliseconds. NaN when the answer does not say it exactly. */
function changedAt(event: RemoteEvent) {
  const updated = event?.updated
  return typeof updated === 'string' && /(Z|[+-]\d{2}:?\d{2})$/.test(updated)
    ? Date.parse(updated)
    : NaN
}

/** Whether Intervals.icu has the workout as it is here, apart from later changes there. */
function isPublished(existing: any) {
  return Boolean(
    existing.syncStatus === 'SYNCED' &&
    existing.lastSyncedAt &&
    (!existing.lastStructureEditedAt || existing.lastStructureEditedAt <= existing.lastSyncedAt)
  )
}

/** Whether the workout has an edit that Intervals.icu does not have yet. */
function isUnpublished(existing: any) {
  return Boolean(
    existing.modifiedLocally && existing.syncStatus && existing.syncStatus !== 'SYNCED'
  )
}

/** Whether the steps or the duration here were edited and Intervals.icu does not have them yet. */
function hasUnpublishedSession(existing: any) {
  if (!isUnpublished(existing)) return false
  if (['USER', 'AI'].includes(existing.lastStructureEditSource)) return true
  const previous: RemoteEvent = existing.rawJson
  const duration = EVENT_VALUES.duration(previous) ?? previous?.workout_doc?.duration
  return Boolean(previous?.id) && (existing.durationSec || 0) !== Math.round(duration || 0)
}

/** The unpublished title, day and time of the athlete. They stay, whatever changed there. */
function unpublishedColumns(existing: any) {
  const previous: RemoteEvent = existing.rawJson
  if (!isUnpublished(existing) || !previous?.id) return []
  const [day, time] = String(previous.start_date_local ?? '').split('T')
  const isEdited = {
    title: existing.title && comparable(existing.title) !== comparable(previous.name),
    date: day && existing.date && existing.date.toISOString().slice(0, 10) !== day,
    startTime: time && (existing.startTime || DEFAULT_WORKOUT_START_TIME) !== time.slice(0, 5)
  }
  return Object.entries(isEdited).flatMap(([column, edited]) => (edited ? [column] : []))
}

/** Whether the event seen last includes the last publication, so that a difference is news. */
function hasCurrentEvent(existing: any) {
  return (
    Boolean(existing.rawJson?.id) &&
    !(existing.lastSyncedAt && existing.lastSyncedAt > (existing.lastRemoteStructureSeenAt ?? 0))
  )
}

/** How far the clock of Intervals.icu may be from ours. */
const CLOCK_TOLERANCE_MS = 60_000

/**
 * Whether an event is certainly newer than what was published. Its own times tell that best; ours
 * can only be compared with a margin, and an answer may have no time that can be read.
 */
function isNewerEvent(existing: any, event: RemoteEvent) {
  const seenAt = hasCurrentEvent(existing) ? changedAt(existing.rawJson) : NaN
  return Number.isNaN(seenAt)
    ? changedAt(event) > existing.lastSyncedAt.getTime() + CLOCK_TOLERANCE_MS
    : changedAt(event) >= seenAt
}

/** Whether an event is older than the one seen last. */
function isOutdatedEvent(existing: any, normalized: Record<string, any>) {
  const event: RemoteEvent = normalized.rawJson
  if (
    existing.externalId !== normalized.externalId ||
    String(existing.rawJson?.id) !== String(event?.id)
  ) {
    return false
  }
  const previouslyChanged = changedAt(existing.rawJson)
  return Number.isNaN(previouslyChanged)
    ? isPublished(existing) &&
        hasCurrentEvent(existing) &&
        changedAt(event) < existing.lastSyncedAt.getTime() - CLOCK_TOLERANCE_MS
    : changedAt(event) < previouslyChanged
}

/** Whether a publication comes back unchanged. Its parsed text holds less than the steps here. */
function isUnchangedPublication(existing: any, normalized: Record<string, any>) {
  if (existing.externalId !== normalized.externalId || !isPublished(existing)) return false
  const event: RemoteEvent = normalized.rawJson
  const changed = changedAt(event)
  const publishedAt = existing.lastSyncedAt.getTime()
  // Where the times leave a doubt, the event has to look like the workout here.
  const isOwnVersion =
    changed <= publishedAt ||
    (!(changed > publishedAt + CLOCK_TOLERANCE_MS) &&
      normalized.title === existing.title &&
      normalized.durationSec === existing.durationSec)
  const isSeenBefore =
    String(existing.rawJson?.id) !== String(event?.id) ||
    !hasCurrentEvent(existing) ||
    (changed === changedAt(existing.rawJson) &&
      isSameEvent(existing.rawJson, event) &&
      CALCULATED_VALUES.every((value) => isKnownValue(existing, event, value)) &&
      !existing.rawJson[STEPS_MISSING])
  // Intervals.icu can read steps from the text of a workout that has none here.
  const bringsSteps =
    existing.type !== 'Rest' &&
    !hasStructuredWorkoutContent(existing.structuredWorkout) &&
    hasStructuredWorkoutContent(normalized.structuredWorkout)
  return isOwnVersion && isSeenBefore && !bringsSteps
}

/** Marks a saved event whose new text came without the steps that Intervals.icu read from it. */
const STEPS_MISSING = 'coachWattsStepsMissing'

/** The event to compare the next one with. An answer may leave out what has not changed. */
function eventToSave(existing: any, event: RemoteEvent) {
  const previous: RemoteEvent = existing.rawJson
  const enteredLoad = enteredLoadOf(previous)
  if (event && enteredLoad !== undefined) event = { ...event, ...enteredLoadMark(enteredLoad) }
  if (!event || !previous?.id || String(previous.id) !== String(event.id)) return event
  const saved: Record<string, any> = { ...event }
  for (const key of [
    'start_date_local',
    'name',
    'type',
    'category',
    'description',
    'updated'
  ] as const) {
    if (saved[key] === undefined && previous[key] !== undefined) saved[key] = previous[key]
  }
  const duration = EVENT_VALUES.duration(previous)
  if (EVENT_VALUES.duration(event) === undefined && duration !== undefined) {
    saved.moving_time = duration
  }
  // Numbers from before a publication are none to compare with.
  if (hasCurrentEvent(existing)) {
    for (const [value, key] of [
      ['distance', 'distance'],
      ['load', 'icu_training_load'],
      ['intensity', 'icu_intensity']
    ] as const) {
      const known = EVENT_VALUES[value](previous)
      if (EVENT_VALUES[value](event) === undefined && known !== undefined) saved[key] = known
    }
  }
  if (
    event.workout_doc === undefined &&
    (previous[STEPS_MISSING] || !isSameValue(previous, event, 'description'))
  ) {
    saved[STEPS_MISSING] = true
  }
  return saved
}

/**
 * Saves the event of a publication that could not be marked, because the workout changed meanwhile.
 * Without it, an import would take our own publication for a change in Intervals.icu. Returns
 * whether it was an import of this very event that changed the workout; a conflict that it found is
 * none.
 */
export async function savePublishedEvent(workoutId: string, event: any, publishedAt: Date) {
  if (!('rawJson' in buildPublishedEventFields(event, publishedAt, null))) return false
  const workout = await prisma.plannedWorkout.findUnique({
    where: { id: workoutId },
    select: { syncConflict: true, rawJson: true }
  })
  if (!workout) return false
  const saved = workout.rawJson as RemoteEvent
  const isSameId = String(saved?.id) === String(event.id)
  if (isSameId && changedAt(saved) > changedAt(event)) return false
  const isImported = isSameId && changedAt(saved) === changedAt(event) && isSameEvent(saved, event)
  if (workout.syncConflict && !isImported) return false
  await prisma.plannedWorkout.updateMany({
    where: { id: workoutId },
    data: {
      ...buildPublishedEventFields(event, publishedAt, saved),
      ...(isImported && { syncConflict: false, pendingRemoteStructuredWorkout: Prisma.DbNull })
    }
  })
  return isImported
}

const eventTime = (event: RemoteEvent) =>
  String(event?.start_date_local ?? '')
    .split('T')[1]
    ?.slice(0, 5)

/**
 * Whether the time of an event is only the one sent for a workout that has none here: an event
 * always has a time, so it must not come back as one that the athlete chose.
 */
function isPlaceholderTime(existing: any, event: RemoteEvent) {
  if (existing.startTime) return false
  const time = eventTime(event)
  return time === DEFAULT_WORKOUT_START_TIME || time === eventTime(existing.rawJson)
}

/** Whether an event is as the last import saw it. Its steps follow from its description. */
function isSameEvent(previous: RemoteEvent, event: RemoteEvent) {
  if (!previous?.id || !event) return false
  const values: EventValue[] = ['start', 'name', 'type', 'category', 'description', 'duration']
  return values.every((value) => isSameValue(previous, event, value))
}

/** Intervals.icu calculates these itself, so its first value for a publication is no change. */
const CALCULATED_VALUES: EventValue[] = ['distance', 'load', 'intensity']

/** Whether a value of an event is no news, so that the one here stays. */
function isKnownValue(existing: any, event: RemoteEvent, value: EventValue) {
  const previous: RemoteEvent = existing.rawJson
  // A publication after the last import changed the event too, so a difference proves nothing.
  const isComparable = hasCurrentEvent(existing)
  if (!isComparable && isUnpublished(existing)) return true
  const read = EVENT_VALUES[value]
  if (
    isPublished(existing) &&
    CALCULATED_VALUES.includes(value) &&
    existing[COLUMNS_OF_VALUE[value][0]!] != null &&
    (!isComparable || read(previous) == null || read(event) == null)
  ) {
    return true
  }
  return isComparable && isSameValue(previous, event, value)
}

/** They belong to the steps and the duration, so they change only together with them. */
const SESSION_NUMBERS = ['durationSec', 'distanceMeters', 'tss', 'workIntensity']

const isCompletedPlan = (existing: any) =>
  existing.completed && hasStructuredWorkoutContent(existing.structuredWorkout)

/**
 * Leaves out what is not new in Intervals.icu where the version here must stay: an edit that
 * Intervals.icu does not have yet, the plan of a completed session, and what was published.
 */
function withoutKnownValues(
  existing: any,
  normalized: Record<string, any>,
  isRestReplaced: boolean
) {
  if (!isUnpublished(existing) && !isCompletedPlan(existing) && !isPublished(existing)) {
    return normalized
  }
  const changes = { ...normalized }
  for (const value of Object.keys(COLUMNS_OF_VALUE) as EventValue[]) {
    // A replaced rest day has no values to keep, but the answer may leave some out.
    const isKnown = isRestReplaced
      ? EVENT_VALUES[value](normalized.rawJson) === undefined
      : isKnownValue(existing, normalized.rawJson, value)
    if (isKnown)
      COLUMNS_OF_VALUE[value].forEach((column) => Reflect.deleteProperty(changes, column))
  }
  unpublishedColumns(existing).forEach((column) => Reflect.deleteProperty(changes, column))
  if (hasUnpublishedSession(existing)) {
    SESSION_NUMBERS.forEach((column) => Reflect.deleteProperty(changes, column))
  }
  return changes
}

/**
 * Whether the text that Intervals.icu reads the steps from is no news. The steps here hold more
 * than what it reads.
 */
function areStepsKnown(existing: any, event: RemoteEvent) {
  const hasPublishedSteps =
    isPublished(existing) && hasStructuredWorkoutContent(existing.structuredWorkout)
  if (!isUnpublished(existing) && !isCompletedPlan(existing) && !hasPublishedSteps) return false
  if (existing.rawJson?.[STEPS_MISSING] && event?.workout_doc !== undefined) return false
  return (
    isKnownValue(existing, event, 'description') &&
    (hasPublishedSteps || isKnownValue(existing, event, 'duration'))
  )
}

/**
 * What an import saves on a rest day of the athlete; null when a session has replaced it.
 * Intervals.icu has no rest days, so a published one comes back as another sport, and may still
 * have the duration of the session it was before, which publishing does not clear.
 */
function keepRestDay(existing: any, normalized: Record<string, any>, seenAt: Date) {
  if (existing.type !== 'Rest') return null
  const event: RemoteEvent = normalized.rawJson
  const seen = { lastRemoteStructureSeenAt: seenAt }
  // Nothing new there; the rest day may not have reached Intervals.icu yet.
  if (isSameEvent(existing.rawJson, event)) return { externalId: normalized.externalId, ...seen }
  if (normalized.type !== normalizeIntervalsSportType('Rest')) return null

  const duration = normalized.durationSec
  const isOwnDuration =
    !duration ||
    duration === existing.durationSec ||
    duration === Math.round(EVENT_VALUES.duration(existing.rawJson) ?? 0)
  const isOwnDescription =
    cleanIntervalsDescription(event?.description || '') ===
    cleanIntervalsDescription(existing.description || '')
  const isOwnEvent =
    isOwnDuration &&
    (!duration || normalized.title?.trim() === existing.title?.trim()) &&
    (isOwnDescription || !hasStructuredWorkoutContent(normalized.structuredWorkout))
  if (!isOwnEvent) return null

  const {
    type: _type,
    durationSec: _durationSec,
    distanceMeters: _distanceMeters,
    tss: _tss,
    workIntensity: _workIntensity,
    structuredWorkout: _structuredWorkout,
    description,
    ...fields
  } = normalized
  return { ...fields, ...(isOwnDescription ? {} : { description }), ...seen }
}

const isGymType = (type?: string | null) => type === 'WeightTraining' || type === 'Gym'

/** Whether the session became one of another sport there, which the steps here do not fit. */
function isSportReplaced(existing: any, normalized: Record<string, any>) {
  const { structuredWorkout } = existing
  const event: RemoteEvent = normalized.rawJson
  if (
    existing.modifiedLocally ||
    (hasCurrentEvent(existing) && isSameValue(existing.rawJson, event, 'type'))
  ) {
    return false
  }
  const from = namedWorkoutSport(existing.type)
  const to = namedWorkoutSport(normalized.type)
  return Boolean(
    from &&
    to &&
    from !== to &&
    (structuredWorkout?.exercises?.length ||
      structuredWorkout?.blocks?.length ||
      Array.isArray(event?.workout_doc?.steps))
  )
}

/**
 * Whether the steps that an import brought, or that were published, were removed in Intervals.icu.
 * An answer that leaves the steps out proves nothing, and an empty one only if the text they come
 * from changed as well.
 */
function areStepsRemoved(existing: any, normalized: Record<string, any>) {
  const { structuredWorkout } = existing
  if (
    existing.modifiedLocally ||
    !(
      existing.lastStructureEditSource === 'REMOTE_IMPORT' ||
      (isPublished(existing) && hasCurrentEvent(existing))
    ) ||
    structuredWorkout?.exercises?.length ||
    structuredWorkout?.blocks?.length ||
    isGymType(existing.type) ||
    isGymType(normalized.type)
  ) {
    return false
  }
  const event: RemoteEvent = normalized.rawJson
  if (!event || event.workout_doc === undefined) return false
  if (Array.isArray(event.workout_doc?.steps)) return true
  const previous: RemoteEvent = existing.rawJson
  return (
    Boolean(previous?.id) &&
    event.description !== undefined &&
    (Boolean(previous![STEPS_MISSING]) ||
      (event.description || '') !== (previous?.description || ''))
  )
}

/**
 * Whether the athlete still has to choose a version. Earlier releases also saved conflicts for
 * imports that were never edited or published here. Those have nothing to choose, and no new
 * conflict can look like them.
 */
function hasOpenConflict(existing: any) {
  const isUntouchedImport =
    !existing.modifiedLocally &&
    existing.lastStructureEditSource === 'REMOTE_IMPORT' &&
    !isPublished(existing)
  return Boolean(existing.syncConflict) && !isUntouchedImport
}

export type ImportDecision = 'nothing_changed' | 'keep_local' | 'take_remote' | 'conflict'

/**
 * What an import does with a stored workout:
 * - `nothing_changed`: the event has no news at all.
 * - `keep_local`: the steps here stay, and other new values are taken.
 * - `take_remote`: the steps of the event replace the ones here, also when it has none any more.
 * - `conflict`: the steps here stay until the athlete chooses. An open conflict only gets the
 *   newer remote version.
 */
export function decideImport(existing: any, normalized: Record<string, any>): ImportDecision {
  if (isOutdatedEvent(existing, normalized) || isUnchangedPublication(existing, normalized)) {
    return 'nothing_changed'
  }
  // A session has replaced the rest day, so nothing of the rest day is left to protect.
  if (existing.type === 'Rest' && normalized.type !== 'Rest') {
    existing = { ...existing, modifiedLocally: false }
  }

  const incoming = normalized.structuredWorkout
  const isReplaced = isSportReplaced(existing, normalized)
  if (!isReplaced && areStepsKnown(existing, normalized.rawJson)) return 'keep_local'

  const isOpen = hasOpenConflict(existing)
  const hasSteps = hasStructuredWorkoutContent(existing.structuredWorkout)
  if (!hasStructuredWorkoutContent(incoming)) {
    if (!hasSteps && !isOpen) return 'keep_local'
    const isRemoved = isReplaced || areStepsRemoved(existing, normalized)
    if (!isRemoved && !(incoming && existing.modifiedLocally)) return 'keep_local'
  }

  const { accept, reason } = shouldAcceptRemoteStructure(existing, incoming ?? {})
  if (reason === 'same_hash' || reason === 'remote_unchanged') return 'keep_local'
  // Published steps go only for a change that is certainly later. Else the athlete decides.
  const isDoubtful =
    isPublished(existing) && hasSteps && !isNewerEvent(existing, normalized.rawJson)
  // New steps must fit a session that was edited here, or the athlete decides.
  const isOtherSession =
    hasUnpublishedSession(existing) &&
    (namedWorkoutSport(existing.type) !== namedWorkoutSport(normalized.type) ||
      (existing.durationSec &&
        !durationMatches(
          existing.durationSec,
          getStructuredWorkoutStepDurationSec(incoming) ?? normalized.durationSec
        )))
  return !accept || isOpen || isDoubtful || isOtherSession ? 'conflict' : 'take_remote'
}

/**
 * Keeps the numbers of a session whose steps stay: an import calculated them from the steps, or the
 * athlete entered them. For an untouched session, a number that is new in the event counts more.
 */
function keepNumbers(updateData: Record<string, any>, existing: any, isUntouched: boolean) {
  const previous: RemoteEvent = existing.rawJson
  for (const value of ['duration', 'distance', 'load', 'intensity'] as const) {
    const column = COLUMNS_OF_VALUE[value][0]!
    const isNew =
      isUntouched &&
      previous?.id &&
      !isSameValue(previous, updateData.rawJson, value) &&
      !isKnownValue(existing, updateData.rawJson, value)
    if (!isNew || updateData[column] == null) Reflect.deleteProperty(updateData, column)
  }
}

/** The canonical write of an accepted import. Without steps the numbers of the event count. */
function acceptedImportFields(
  options: Parameters<typeof buildRemoteImportAcceptedWriteData>[0],
  normalized: Record<string, any>
) {
  const { data, metrics } = buildRemoteImportAcceptedWriteData(options)
  return {
    ...data,
    distanceMeters: metrics.distanceMeters || normalized.distanceMeters,
    ...(hasStructuredWorkoutContent(options.structure)
      ? {}
      : { tss: normalized.tss, workIntensity: normalized.workIntensity })
  }
}

type ImportOptions = {
  existingRecord: any | null | undefined
  normalizedPlanned: Record<string, any>
  sportSettings: any
  seenAt: Date
}

/** Merge remote import payloads with local conflict rules and canonical accepted writes. */
export function buildIntervalsImportPersistenceFields(options: ImportOptions) {
  const fields: Record<string, any> = buildImportFields(options)
  return options.existingRecord && fields.rawJson
    ? { ...fields, rawJson: eventToSave(options.existingRecord, fields.rawJson) }
    : fields
}

function buildImportFields(options: ImportOptions): Record<string, any> {
  const { existingRecord, normalizedPlanned, sportSettings, seenAt } = options
  if (existingRecord) return buildImportUpdateFields(existingRecord, options)

  const newStruct = normalizedPlanned.structuredWorkout
  const createData: Record<string, any> = { ...normalizedPlanned }
  if (newStruct && typeof newStruct === 'object') {
    const accepted = acceptedImportFields(
      {
        structure: newStruct,
        zoneProfileSnapshot: (newStruct as any).zoneProfileSnapshot,
        sportSettings,
        preservePlannedDuration: normalizedPlanned.durationSec,
        seenAt,
        incrementRevision: false,
        workoutType: normalizedPlanned.type
      },
      normalizedPlanned
    )
    Object.assign(createData, accepted)
  }
  return createData
}

function buildImportUpdateFields(existing: any, options: ImportOptions): Record<string, any> {
  const { normalizedPlanned: normalized, sportSettings, seenAt } = options
  const { externalId, structuredWorkout: incoming, rawJson } = normalized

  const decision = decideImport(existing, normalized)
  if (decision === 'nothing_changed') {
    if (isOutdatedEvent(existing, normalized)) return { externalId }
    const seen = { externalId, lastRemoteStructureSeenAt: seenAt }
    return existing.syncConflict ? seen : { ...seen, rawJson, remoteStructureHash: null }
  }

  const restDay = keepRestDay(existing, normalized, seenAt)
  const isRestReplaced = !restDay && existing.type === 'Rest' && normalized.type !== 'Rest'
  if (isRestReplaced) existing = { ...existing, modifiedLocally: false }
  // Linking a recording completes a workout, and only unlinking it opens the workout again.
  const imported: Record<string, any> =
    restDay ?? withoutKnownValues(existing, normalized, isRestReplaced)
  const { completed: _completed, structuredWorkout: _structuredWorkout, ...updateData } = imported
  // Our tag in a text that is not new says nothing about a session that became the athlete's since.
  if (existing.rawJson?.id && isSameValue(existing.rawJson, rawJson, 'description')) {
    delete updateData.managedBy
  }
  if (isPlaceholderTime(existing, rawJson)) Reflect.deleteProperty(updateData, 'startTime')
  if (restDay) return updateData
  if (isRestReplaced) {
    updateData.modifiedLocally = false
    const seenDuration = EVENT_VALUES.duration(existing.rawJson)
    if (seenDuration) updateData.durationSec ??= Math.round(seenDuration)
  }
  updateData.lastRemoteStructureSeenAt = seenAt

  if (decision === 'conflict') {
    keepNumbers(updateData, existing, false)
    const { durationSec } = normalized
    const pending = incoming ?? { steps: [], ...(durationSec && { duration: durationSec }) }
    // Without steps the accepted version has only the numbers of the event
    const remoteNumbers = !hasStructuredWorkoutContent(pending) && {
      tss: normalized.tss ?? null,
      workIntensity: normalized.workIntensity ?? null,
      distanceMeters: normalized.distanceMeters ?? null
    }
    return {
      ...updateData,
      remoteStructureHash: computeStructuredWorkoutHash(pending),
      syncConflict: true,
      pendingRemoteStructuredWorkout: { ...pending, ...(remoteNumbers && { remoteNumbers }) }
    }
  }

  if (decision === 'take_remote') {
    if (hasStructuredWorkoutContent(incoming)) {
      const accepted = acceptedImportFields(
        {
          structure: incoming,
          zoneProfileSnapshot: incoming.zoneProfileSnapshot,
          sportSettings,
          preservePlannedDuration: updateData.durationSec ?? existing.durationSec,
          seenAt,
          workoutType: normalized.type ?? existing.type
        },
        updateData
      )
      if (!isUnpublished(existing)) return { ...updateData, ...accepted }
      const merged: Record<string, any> = {
        ...updateData,
        ...accepted,
        // Intervals.icu still has to get the other edits.
        modifiedLocally: true,
        syncStatus: getPendingSyncStatus(existing.syncStatus)
      }
      if (hasUnpublishedSession(existing)) {
        for (const column of SESSION_NUMBERS) {
          if (existing[column] != null) Reflect.deleteProperty(merged, column)
        }
      }
      return merged
    }
    return {
      ...updateData,
      // The numbers here belong to the steps that are gone.
      distanceMeters: normalized.distanceMeters ?? null,
      tss: normalized.tss ?? null,
      workIntensity: normalized.workIntensity ?? null,
      ...buildStructureEditFields(null, 'REMOTE_IMPORT', seenAt),
      structuredWorkout: Prisma.JsonNull,
      structureRevision: { increment: 1 },
      remoteStructureHash: null
    }
  }

  const areStepsRead =
    hasStructuredWorkoutContent(incoming) && !areStepsKnown(existing, normalized.rawJson)
  const remoteHash = areStepsRead ? computeStructuredWorkoutHash(incoming) : null
  const isSame = remoteHash !== null && remoteHash === existing.structureHash
  if (areStepsRead) keepNumbers(updateData, existing, isSame && !existing.modifiedLocally)
  // Without a difference, or without a version of our own, there is nothing to choose.
  const isSettled = existing.syncConflict && (isSame || !hasOpenConflict(existing))
  return {
    ...updateData,
    ...(isSame && { remoteStructureHash: remoteHash }),
    ...(isSettled && CONFLICT_CLOSED)
  }
}

const RAMP_WITHOUT_POWER = /\bramp (?=\d+-\d+% (?:LTHR|HR|Pace)\b|\d+:\d{2}-\d+:\d{2}\/)/g

/**
 * Whether an event has the text that publishing the workout sends. A publication that was
 * interrupted, or is still on its way, has not saved its event yet.
 */
async function isOwnPublication(client: DbClient, workoutId: string, event: RemoteEvent) {
  try {
    const workout = await client.plannedWorkout.findUnique({ where: { id: workoutId } })
    if (!workout || !event?.description) return false
    const payload = await buildIntervalsSyncPayload(workout.userId, workout)
    const text = (value: string) => comparable(value.replaceAll('[CoachWatts]', ''))
    const written = String(payload.workout_doc || payload.description)
    // Earlier releases left out "ramp" in front of a heart rate or a pace. Once the event has been
    // seen with it, its absence is a change made there.
    const lastSeen = (workout.rawJson as RemoteEvent)?.description
    const isSeenWithRamps = typeof lastSeen === 'string' && text(lastSeen) === text(written)
    const sent = [
      written,
      ...(isSeenWithRamps ? [] : [written.replace(RAMP_WITHOUT_POWER, '')])
    ].map(text)
    return (
      comparable(event.name) === comparable(workout.title) &&
      (!event.type || event.type === normalizeIntervalsSportType(workout.type)) &&
      String(event.start_date_local).slice(0, 10) === workout.date.toISOString().slice(0, 10) &&
      sent.includes(text(event.description))
    )
  } catch (error) {
    console.error(`Failed to compare workout ${workoutId} with its Intervals.icu event:`, error)
    return false
  }
}

/** The fields to update a stored workout with. Our own publication is no conflict. */
async function buildImportUpdate(client: DbClient, options: ImportOptions) {
  const { existingRecord, normalizedPlanned, seenAt } = options
  const fields: Record<string, any> = buildIntervalsImportPersistenceFields(options)
  if (existingRecord?.modifiedLocally && !existingRecord.syncConflict) {
    // Earlier releases did not always mark a published workout as clean.
    const isUnmarked =
      isPublished(existingRecord) &&
      decideImport(existingRecord, normalizedPlanned) === 'nothing_changed'
    // While an edit is on its way, its event can come back with a load that was calculated there.
    const changesLoad = fields.tss !== undefined && fields.tss !== existingRecord.tss
    if (
      (isUnmarked || changesLoad) &&
      !fields.syncConflict &&
      !fields.structuredWorkout &&
      (await isOwnPublication(client, existingRecord.id, normalizedPlanned.rawJson))
    ) {
      if (isUnmarked && fields.rawJson) {
        const { structuredWorkout, lastSyncedAt } = existingRecord
        return { ...fields, ...buildStructurePublishFields(structuredWorkout, lastSyncedAt) }
      }
      const { tss: _tss, distanceMeters: _distance, workIntensity: _intensity, ...rest } = fields
      return rest
    }
  }
  const isNewConflict = fields.syncConflict === true && !existingRecord?.syncConflict
  const replacesPublished = Boolean(
    existingRecord &&
    fields.structuredWorkout &&
    (isPublished(existingRecord) || isUnpublished(existingRecord))
  )
  if (
    !(isNewConflict || replacesPublished) ||
    !(await isOwnPublication(client, existingRecord.id, normalizedPlanned.rawJson))
  ) {
    return fields
  }
  return {
    externalId: normalizedPlanned.externalId,
    rawJson: fields.rawJson,
    lastRemoteStructureSeenAt: seenAt,
    remoteStructureHash: null
  }
}

const MAX_IMPORT_ATTEMPTS = 5

/**
 * Saves an import of a stored workout. A move to another day in Intervals.icu does the same as one
 * here: a skipped workout is planned again, and it goes to the week of its new day. `save` returns
 * whether it saved.
 */
async function saveImport(
  client: DbClient,
  userId: string,
  current: { id: string; date?: Date | null },
  data: Record<string, any>,
  save: (client: DbClient, data: Record<string, any>) => Promise<boolean>
) {
  const isMoved = data.date && current.date && data.date.getTime() !== current.date.getTime()
  if (!isMoved) return save(client, data)

  const saveMove = async (tx: Prisma.TransactionClient) => {
    await lockUser(tx, userId)
    const stored = await tx.plannedWorkout.findUnique({
      where: { id: current.id },
      select: {
        id: true,
        externalId: true,
        managedBy: true,
        completionStatus: true,
        trainingWeekId: true,
        publishTargets: PUBLISHED_EVENT_TARGETS
      }
    })
    if (!stored) return save(tx, data)
    const { trainingWeek, publishTargets, ...columns } = await trainingWeekAfterMove(
      tx,
      stored,
      data.date
    )
    const isSaved = await save(tx, {
      ...data,
      ...reopenIfSkipped(stored),
      ...columns,
      ...(trainingWeek && { trainingWeekId: trainingWeek.connect?.id ?? null })
    })
    if (isSaved && publishTargets) {
      await tx.plannedWorkout.update({ where: { id: stored.id }, data: { publishTargets } })
    }
    return isSaved
  }
  // The shared client is a proxy without keys, so `in` would not find it.
  const { $transaction } = client as Partial<typeof prisma>
  return typeof $transaction === 'function'
    ? (client as typeof prisma).$transaction(saveMove, USER_LOCK_TRANSACTION)
    : saveMove(client)
}

/**
 * Upsert Intervals planned workouts; avoids duplicate (userId, externalId) races. Returns the id of
 * a workout whose new steps were merged with unpublished edits, so that it has to be published.
 */
export async function persistIntervalsPlannedWorkoutImport(
  client: DbClient,
  options: {
    userId: string
    existingRecord: any | null | undefined
    normalizedPlanned: Record<string, any>
    sportSettings: any
    seenAt: Date
  }
): Promise<string | undefined> {
  const { userId, existingRecord, normalizedPlanned, sportSettings, seenAt } = options
  const externalId = normalizedPlanned.externalId

  const mergedId = (data: Record<string, any>, workoutId: string) =>
    data.syncStatus === 'PENDING' ? workoutId : undefined

  if (existingRecord?.updatedAt) {
    // A bulk import reads the workouts before it starts, so this one may have been edited,
    // published or deleted meanwhile. One that keeps changing waits for the next import.
    let current = existingRecord
    for (let attempt = 0; current && attempt < MAX_IMPORT_ATTEMPTS; attempt++) {
      const data = await buildImportUpdate(client, { ...options, existingRecord: current })
      const { id, updatedAt, modifiedLocally, syncStatus } = current
      const isSaved = await saveImport(client, userId, current, data, async (db, fields) => {
        const { count } = await db.plannedWorkout.updateMany({
          // An edit can be saved within the same millisecond.
          where: { id, updatedAt, modifiedLocally, syncStatus },
          data: fields
        })
        return count > 0
      })
      if (isSaved) {
        await discardAdherenceIfReplanned(current, current.id, data)
        return mergedId(data, current.id)
      }
      current = await client.plannedWorkout.findUnique({ where: { id: current.id } })
    }
    return
  }

  if (existingRecord && existingRecord.externalId !== externalId) {
    const data = await buildImportUpdate(client, options)
    await saveImport(client, userId, existingRecord, data, async (db, fields) => {
      await db.plannedWorkout.update({ where: { id: existingRecord.id }, data: fields })
      return true
    })
    await discardAdherenceIfReplanned(existingRecord, existingRecord.id, data)
    return mergedId(data, existingRecord.id)
  }

  const createData = buildIntervalsImportPersistenceFields({
    existingRecord: null,
    normalizedPlanned,
    sportSettings,
    seenAt
  }) as Prisma.PlannedWorkoutUncheckedCreateInput

  const recordForUpdate =
    existingRecord ??
    (await client.plannedWorkout.findUnique({
      where: { userId_externalId: { userId, externalId } }
    }))

  const data = await buildImportUpdate(client, { ...options, existingRecord: recordForUpdate })
  const upsert = async (db: DbClient, update: Record<string, any>) => {
    await db.plannedWorkout.upsert({
      where: { userId_externalId: { userId, externalId } },
      create: createData,
      update
    })
    return true
  }
  if (!recordForUpdate) {
    await upsert(client, data)
    return undefined
  }
  await saveImport(client, userId, recordForUpdate, data, upsert)
  await discardAdherenceIfReplanned(recordForUpdate, recordForUpdate.id, data)
  return mergedId(data, recordForUpdate.id)
}

/**
 * Sole owner for planned-workout structure writes. The structure, derived metrics,
 * hash, revision, and sync intent are written together, optionally guarded by a
 * generation revision so late Trigger jobs cannot partially overwrite a newer edit.
 */
export async function writeCanonicalPlannedWorkoutStructure(
  options: CanonicalWriteOptions & {
    plannedWorkoutId: string
    expectedGenerationRevision?: number
    /** With `expectedGenerationRevision`: a new load does not move that one, but it was read. */
    expectedTss?: number | null
    /** Writes only while the structure still has this revision; otherwise `stale` is true. */
    expectedStructureRevision?: number
    /** Writes only while the description is still this one: editing it alone moves no revision. */
    expectedDescription?: string | null
    /** Together with it: writes only while this is the version of Intervals.icu to choose from. */
    expectedRemoteStructureHash?: string | null
    /**
     * What a manual edit does to a load that was set by hand, unless `extra` has one: it stays,
     * scales with the steps (edits by the AI), or is calculated again.
     */
    handSetLoad?: 'keep' | 'scale' | 'recalculate'
    /**
     * Only the messages of the structure change: the duration, distance, load and intensity stay
     * as they are stored now. `syncStatus` is not used either.
     */
    messagesOnly?: boolean
    tx?: DbClient
  }
) {
  const client = options.tx || prisma
  const previous = await client.plannedWorkout.findUnique({
    where: { id: options.plannedWorkoutId },
    select: {
      type: true,
      structuredWorkout: true,
      lastGenerationContext: true,
      distanceMeters: true,
      durationSec: true,
      tss: true,
      workIntensity: true,
      rawJson: true,
      syncStatus: true,
      completed: true,
      completionStatus: true,
      completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 }
    }
  })
  options = { ...options, workoutType: options.workoutType ?? previous?.type }
  const { canonical, metrics, data } = buildCanonicalPlannedWorkoutWriteData(options)

  const loadMode = options.handSetLoad ?? 'keep'
  // Once a session is done, what was planned is what the activity is compared with.
  const keepsTotals =
    options.messagesOnly ||
    (options.source === 'AI_GENERATION' &&
      Boolean(
        previous?.completed ||
        previous?.completionStatus === 'COMPLETED' ||
        previous?.completedWorkouts?.length
      ))
  // Callers only supply a load that somebody chose, except an import with that of its event.
  let isHandSet = keepsTotals
    ? hasHandSetMark(previous?.structuredWorkout)
    : options.source !== 'INTERVALS_IMPORT' && typeof options.extra?.tss === 'number'
  if (keepsTotals) {
    for (const field of ['durationSec', 'distanceMeters', 'tss', 'workIntensity']) {
      data[field] = undefined
    }
    // The kept load comes from the earlier rating.
    const { loadRating: _new, ...structure } = canonical as Record<string, unknown>
    const { loadRating } = (previous?.structuredWorkout ?? {}) as Record<string, unknown>
    data.structuredWorkout = loadRating ? { ...structure, loadRating } : structure
  }
  if (options.messagesOnly) {
    // Left out when nothing was published, as a first publication may just be under way.
    data.syncStatus = previous?.syncStatus === 'LOCAL_ONLY' ? undefined : 'PENDING'
  } else if (
    !keepsTotals &&
    (options.source === 'MANUAL_EDIT' || options.source === 'AI_GENERATION') &&
    loadMode !== 'recalculate' &&
    options.extra?.tss === undefined
  ) {
    const context = metricsContext(options)
    // The author's thresholds that rated these steps are no longer known.
    const keepsRating =
      options.source === 'MANUAL_EDIT' &&
      previous?.tss &&
      hasUnratedSteps(previous.structuredWorkout, context) &&
      hasSameThresholds(previous.structuredWorkout, context.refs) &&
      hasSameRatedSteps(previous.structuredWorkout, canonical, context)
    // A load entered for a session that had no steps yet, which its first steps do not replace.
    const enteredLoad =
      previous &&
      !hasRenderableStructure(previous.structuredWorkout) &&
      previous.tss !== null &&
      enteredLoadOf(previous.rawJson) === previous.tss
        ? previous.tss
        : null
    const load = keepsRating
      ? previous.tss
      : (enteredLoad ?? findEditedSessionLoad(previous, canonical, context, loadMode))
    if (load !== null) data.tss = load
    isHandSet = keepsRating ? hasHandSetMark(previous.structuredWorkout) : load !== null
    if (keepsRating) {
      const { loadRating } = previous.structuredWorkout as any
      if (loadRating) data.structuredWorkout = { ...canonical, loadRating }
      if (previous.workIntensity) data.workIntensity = previous.workIntensity
    }
  }
  // Only the mark tells it for good: later steps can come to the same load by chance.
  if (isHandSet) data.structuredWorkout = markHandSetLoad(data.structuredWorkout, true)
  if (data.lastGenerationContext && wasSkippedBeforeDone(previous?.lastGenerationContext)) {
    data.lastGenerationContext = markSkippedBeforeDone(data.lastGenerationContext, true)
  }

  // A total that came from the replaced structure must not outlive it. A distance that was
  // planned without one (a weekly plan sets it on the session) stays.
  if (metrics.partialDistance && !keepsTotals && options.extra?.distanceMeters === undefined) {
    // Keep the part of the swim or row that only the session total accounts for.
    const before = explicitMeters(previous?.structuredWorkout, previous?.type)
    const after = explicitMeters(canonical, options.workoutType)
    const stored = previous?.distanceMeters ?? 0
    if (after !== before) {
      data.distanceMeters = after ? after + Math.max(0, stored - before) : null
    } else if (stored > 0) {
      data.distanceMeters = stored < after ? after : undefined
    }
  } else if (
    !metrics.distanceMeters &&
    !metrics.partialDistance &&
    !keepsTotals &&
    options.extra?.distanceMeters === undefined
  ) {
    const stored = previous?.structuredWorkout
    const replacesTotal =
      computeMetrics(stored, options).distanceMeters > 0 ||
      (Number(previous?.distanceMeters) > 0 &&
        previous?.distanceMeters === computeMetrics(stored, options, true).distanceMeters)
    if (replacesTotal || options.source === 'AI_GENERATION') {
      // A run by heart rate has no pace, so its total is estimated from the effort.
      const estimate = computeMetrics(canonical, options, true).distanceMeters
      if (estimate || replacesTotal) data.distanceMeters = estimate || null
    }
  }

  if (options.source === 'MANUAL_EDIT' && options.incrementRevision !== false) {
    await supersedeActiveStructureGenerationRuns(options.plannedWorkoutId, options.tx)
    ;(data as any).generationRevision = { increment: 1 }
  }

  if (options.expectedGenerationRevision !== undefined) {
    const result = await client.plannedWorkout.updateMany({
      where: {
        id: options.plannedWorkoutId,
        generationRevision: options.expectedGenerationRevision,
        ...(options.expectedTss !== undefined && { tss: options.expectedTss })
      },
      data
    })
    if (result.count > 0) {
      await discardAdherenceIfReplanned(previous, options.plannedWorkoutId, data)
    }
    return { canonical, metrics, stale: result.count === 0 }
  }

  try {
    const workout = await client.plannedWorkout.update({
      where: {
        id: options.plannedWorkoutId,
        ...(options.expectedStructureRevision !== undefined
          ? { structureRevision: options.expectedStructureRevision }
          : {}),
        ...(options.expectedDescription !== undefined
          ? { description: options.expectedDescription }
          : {}),
        ...(options.expectedRemoteStructureHash !== undefined
          ? { syncConflict: true, remoteStructureHash: options.expectedRemoteStructureHash }
          : {})
      },
      data
    })
    await discardAdherenceIfReplanned(previous, options.plannedWorkoutId, data)
    return {
      canonical,
      metrics,
      stale: false,
      workout,
      previousSyncStatus: previous?.syncStatus
    }
  } catch (error: any) {
    const isGuarded =
      options.expectedStructureRevision !== undefined || options.expectedDescription !== undefined
    if (!isGuarded || error?.code !== 'P2025') throw error
    return { canonical, metrics, stale: true }
  }
}

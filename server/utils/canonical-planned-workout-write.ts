import { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { prisma } from './db'
import {
  buildPublishedEventFields,
  buildRemoteStructureMergeFields,
  buildStructureEditFields,
  buildStructurePublishFields,
  computeStructuredWorkoutHash,
  hasStructuredWorkoutContent
} from './planned-workout-structure-sync'
import {
  computeStructuredWorkoutMetrics,
  getPendingSyncStatus
} from './structured-workout-persistence'
import { cleanIntervalsDescription, normalizeIntervalsSportType } from './intervals'
import { buildIntervalsSyncPayload } from './planned-workout-sync-payload'
import { markHandSetLoad } from './template-load'
import { resolveWorkoutTargeting } from '../../trigger/utils/workout-targeting'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot,
  validateStructuredWorkoutLimits,
  type StructureSource,
  type ZoneProfileSnapshot
} from '../../shared/structured-workout-contract'
import { validateCanonicalSemantics } from '../../shared/workout-canonical-validation'
import { supersedeActiveStructureGenerationRuns } from './structure-generation-run'

type WriteSource = Extract<
  StructureSource,
  'AI_GENERATION' | 'MANUAL_EDIT' | 'INTERVALS_IMPORT' | 'TEMPLATE' | 'LEGACY_ADAPTER'
>
type DbClient = Prisma.TransactionClient | typeof prisma

export type CanonicalWriteOptions = {
  source: WriteSource
  structure: unknown
  syncStatus?: string | null
  zoneProfileSnapshot?: ZoneProfileSnapshot
  refs?: { ftp: number; lthr: number; maxHr: number; thresholdPace: number }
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

function resolveSportTargetingRefs(sportSettings?: any, userFtp?: number | null) {
  const { targetPolicy } = resolveWorkoutTargeting(sportSettings || {})
  return {
    refs: {
      ftp: Number(sportSettings?.ftp || userFtp || 0),
      lthr: Number(sportSettings?.lthr || 0),
      maxHr: Number(sportSettings?.maxHr || 0),
      thresholdPace: Number(sportSettings?.thresholdPace || 0)
    },
    fallbackOrder: targetPolicy.fallbackOrder as Array<'power' | 'heartRate' | 'pace' | 'rpe'>
  }
}

function computeMetrics(structure: unknown, options: CanonicalWriteOptions) {
  return computeStructuredWorkoutMetrics(structure, {
    refs: options.refs || { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
    fallbackOrder: options.fallbackOrder || ['power', 'heartRate', 'pace', 'rpe'],
    workoutType: options.workoutType
  })
}

/** Builds the Prisma update payload for a canonical structure write. */
export function buildCanonicalPlannedWorkoutWriteData(options: CanonicalWriteOptions) {
  // The mark of a library template says nothing about a session, and would change its hash.
  const canonical = adaptStructuredWorkout(markHandSetLoad(options.structure, false), {
    source: options.source,
    zoneProfileSnapshot: options.zoneProfileSnapshot || createZoneProfileSnapshot({})
  })
  if (!canonical) throw createError({ statusCode: 400, message: 'Invalid structured workout' })
  const limitIssues = validateStructuredWorkoutLimits(canonical)
  const semanticIssues =
    options.source === 'AI_GENERATION' || options.source === 'MANUAL_EDIT'
      ? validateCanonicalSemantics(canonical)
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
  const editSource = mapEditSource(options.source)
  const data: Record<string, unknown> = {
    ...buildStructureEditFields(canonical, editSource),
    ...(options.incrementRevision !== false ? { structureRevision: { increment: 1 } } : {}),
    durationSec: options.preservePlannedDuration || metrics.durationSec || undefined,
    distanceMeters: metrics.distanceMeters || undefined,
    tss: metrics.tss > 0 ? metrics.tss : null,
    workIntensity: metrics.workIntensity || undefined,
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
}) {
  const { refs, fallbackOrder } = resolveSportTargetingRefs(options.sportSettings)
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

/** Canonical fields when scheduling/copying template workouts. */
export function buildTemplateStructureWriteData(options: {
  structure: unknown
  sportSettings?: any
  preservePlannedDuration?: number | null
  allowDiagnostics?: boolean
  syncStatus?: string | null
}) {
  const { refs, fallbackOrder } = resolveSportTargetingRefs(options.sportSettings)
  const result = buildCanonicalPlannedWorkoutWriteData({
    source: 'TEMPLATE',
    structure: options.structure,
    zoneProfileSnapshot: createZoneProfileSnapshot(options.sportSettings || {}),
    refs,
    fallbackOrder,
    preservePlannedDuration: options.preservePlannedDuration,
    allowDiagnostics: options.allowDiagnostics ?? true,
    incrementRevision: false,
    syncStatus: options.syncStatus ?? 'LOCAL_ONLY'
  })
  // Templates store no distance other than their structure's.
  result.data.distanceMeters ??= null
  return result
}

/** Canonical fields for legacy data restore imports. */
export function buildLegacyAdapterWriteData(options: {
  structure: unknown
  preservePlannedDuration?: number | null
}) {
  return buildCanonicalPlannedWorkoutWriteData({
    source: 'LEGACY_ADAPTER',
    structure: options.structure,
    allowDiagnostics: true,
    incrementRevision: false,
    syncStatus: 'LOCAL_ONLY',
    preservePlannedDuration: options.preservePlannedDuration
  })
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

/**
 * What an import saves for an event without news: an answer older than the event seen last, or a
 * publication that comes back unchanged, whose parsed text holds less than the steps here. Null for
 * any other event.
 */
function keepPublished(existing: any, normalized: Record<string, any>, seenAt: Date) {
  const event: RemoteEvent = normalized.rawJson
  if (existing.externalId !== normalized.externalId) return null
  const isSameId = String(existing.rawJson?.id) === String(event?.id)
  const changed = changedAt(event)
  const previouslyChanged = changedAt(existing.rawJson)
  const isComparable = isSameId && hasCurrentEvent(existing)
  const isOutdated =
    isSameId && !Number.isNaN(previouslyChanged)
      ? changed < previouslyChanged
      : isPublished(existing) &&
        isComparable &&
        changed < existing.lastSyncedAt.getTime() - CLOCK_TOLERANCE_MS
  if (isOutdated) return { externalId: normalized.externalId }

  if (!isPublished(existing)) return null
  const publishedAt = existing.lastSyncedAt.getTime()
  // Where the times leave a doubt, the event has to look like the workout here.
  const isOwnVersion =
    changed <= publishedAt ||
    (!(changed > publishedAt + CLOCK_TOLERANCE_MS) &&
      normalized.title === existing.title &&
      normalized.durationSec === existing.durationSec)
  const isUnchangedPublication =
    isOwnVersion &&
    (!isComparable ||
      (changed === previouslyChanged &&
        isSameEvent(existing.rawJson, event) &&
        !existing.rawJson[STEPS_MISSING]))
  if (!isUnchangedPublication) return null
  // Intervals.icu can read steps from the text of a workout that has none here.
  if (
    existing.type !== 'Rest' &&
    !hasStructuredWorkoutContent(existing.structuredWorkout) &&
    hasStructuredWorkoutContent(normalized.structuredWorkout)
  ) {
    return null
  }
  const seen = { externalId: normalized.externalId, lastRemoteStructureSeenAt: seenAt }
  // Earlier releases took a publication that came back for a change in Intervals.icu. That leaves
  // the athlete nothing to choose; any other conflict stays open.
  const isOwnConflict =
    existing.syncConflict &&
    !Number.isNaN(changed) &&
    existing.remoteStructureHash &&
    existing.remoteStructureHash === computeStructuredWorkoutHash(normalized.structuredWorkout)
  if (existing.syncConflict && !isOwnConflict) return seen
  return {
    ...seen,
    rawJson: event,
    remoteStructureHash: null,
    // Publications did not always mark the workout as clean.
    ...((existing.modifiedLocally || isOwnConflict) &&
      buildStructurePublishFields(existing.structuredWorkout, existing.lastSyncedAt))
  }
}

/** Marks a saved event whose new text came without the steps that Intervals.icu read from it. */
const STEPS_MISSING = 'coachWattsStepsMissing'

/** The event to compare the next one with. An answer may leave out what has not changed. */
function eventToSave(existing: any, event: RemoteEvent) {
  const previous: RemoteEvent = existing.rawJson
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
  const fields = buildPublishedEventFields(event, publishedAt)
  if (!('rawJson' in fields)) return false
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
      ...fields,
      ...(isImported && { syncConflict: false, pendingRemoteStructuredWorkout: Prisma.DbNull })
    }
  })
  return isImported
}

/** Whether an event is as the last import saw it. Its steps follow from its description. */
function isSameEvent(previous: RemoteEvent, event: RemoteEvent) {
  if (!previous?.id || !event) return false
  const values: EventValue[] = ['start', 'name', 'type', 'category', 'description', 'duration']
  return values.every((value) => isSameValue(previous, event, value))
}

/**
 * Leaves out what is not new in Intervals.icu where the version here must stay: an edit that
 * Intervals.icu does not have yet, the plan of a completed session, and what was published.
 */
function withoutKnownValues(existing: any, normalized: Record<string, any>) {
  const isUnpublished =
    existing.modifiedLocally && existing.syncStatus && existing.syncStatus !== 'SYNCED'
  const isCompletedPlan =
    existing.completed && hasStructuredWorkoutContent(existing.structuredWorkout)
  const hasPublishedSteps =
    isPublished(existing) && hasStructuredWorkoutContent(existing.structuredWorkout)
  if (!isUnpublished && !isCompletedPlan && !hasPublishedSteps) return normalized

  const previous: RemoteEvent = existing.rawJson
  // A publication after the last import changed the event too, so a difference proves nothing.
  const isComparable = hasCurrentEvent(existing)
  if (!isComparable && !isUnpublished) return normalized
  const isKnown = (value: EventValue) =>
    !isComparable || isSameValue(previous, normalized.rawJson, value)

  const changes = { ...normalized }
  for (const value of Object.keys(COLUMNS_OF_VALUE) as EventValue[]) {
    if (isKnown(value))
      COLUMNS_OF_VALUE[value].forEach((column) => Reflect.deleteProperty(changes, column))
  }
  // The steps come from the text. The ones here hold more than what Intervals.icu reads from it.
  const areStepsNew = previous?.[STEPS_MISSING] && normalized.rawJson?.workout_doc !== undefined
  if (!areStepsNew && isKnown('description') && (hasPublishedSteps || isKnown('duration'))) {
    delete changes.structuredWorkout
  }
  return changes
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

/**
 * Whether the steps that an import brought were removed in Intervals.icu. An answer that leaves
 * the steps out proves nothing, and an empty one only if the text they come from changed as well.
 */
function areImportedStepsRemoved(existing: any, normalized: Record<string, any>) {
  const { structuredWorkout } = existing
  if (
    existing.modifiedLocally ||
    existing.lastStructureEditSource !== 'REMOTE_IMPORT' ||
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
    (event.description || '') !== (previous?.description || '')
  )
}

/**
 * Keeps the numbers of a session whose steps stay: an import calculated them from the steps, or the
 * athlete entered them. For an untouched session, a number that is new in the event counts more.
 */
function keepNumbers(updateData: Record<string, any>, existing: any, isUntouched: boolean) {
  const previous: RemoteEvent = existing.rawJson
  for (const value of ['duration', 'distance', 'load', 'intensity'] as const) {
    const column = COLUMNS_OF_VALUE[value][0]!
    const isNew = isUntouched && previous?.id && !isSameValue(previous, updateData.rawJson, value)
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
  const { sportSettings, seenAt } = options
  let { existingRecord, normalizedPlanned } = options

  if (existingRecord) {
    const published = keepPublished(existingRecord, normalizedPlanned, seenAt)
    if (published) return published

    const restDay = keepRestDay(existingRecord, normalizedPlanned, seenAt)
    const isRestReplaced =
      !restDay && existingRecord.type === 'Rest' && normalizedPlanned.type !== 'Rest'
    // A session has replaced the rest day, so nothing of the rest day is left to protect.
    if (isRestReplaced) existingRecord = { ...existingRecord, modifiedLocally: false }
    normalizedPlanned = restDay ?? withoutKnownValues(existingRecord, normalizedPlanned)
    // Linking a recording completes a workout, and only unlinking it opens the workout again.
    const { completed: _completed, ...updateData } = normalizedPlanned
    if (restDay) return updateData
    if (isRestReplaced) updateData.modifiedLocally = false

    const newStruct = normalizedPlanned.structuredWorkout
    const remoteHasSteps = hasStructuredWorkoutContent(newStruct)
    if (remoteHasSteps || (newStruct && existingRecord.modifiedLocally)) {
      const remoteMerge = buildRemoteStructureMergeFields(existingRecord, newStruct, seenAt)
      const isDoubtful =
        remoteMerge.decision.accept &&
        isPublished(existingRecord) &&
        hasStructuredWorkoutContent(existingRecord.structuredWorkout) &&
        !isNewerEvent(existingRecord, normalizedPlanned.rawJson)
      if (isDoubtful) {
        // Published steps go only for a change that is certainly later. Else the athlete decides.
        delete updateData.structuredWorkout
        keepNumbers(updateData, existingRecord, false)
        Object.assign(updateData, {
          lastRemoteStructureSeenAt: seenAt,
          remoteStructureHash: computeStructuredWorkoutHash(newStruct),
          syncConflict: true,
          pendingRemoteStructuredWorkout: newStruct
        })
      } else if (remoteMerge.decision.accept) {
        const accepted = acceptedImportFields(
          {
            structure: newStruct,
            zoneProfileSnapshot: (newStruct as any).zoneProfileSnapshot,
            sportSettings,
            preservePlannedDuration: normalizedPlanned.durationSec ?? existingRecord.durationSec,
            seenAt
          },
          normalizedPlanned
        )
        Object.assign(updateData, accepted)
      } else {
        if (!('structuredWorkout' in remoteMerge.fields)) {
          delete updateData.structuredWorkout
        }
        keepNumbers(
          updateData,
          existingRecord,
          remoteMerge.decision.reason === 'same_hash' && !existingRecord.modifiedLocally
        )
        Object.assign(updateData, remoteMerge.fields)
      }
    } else {
      delete updateData.structuredWorkout
      updateData.lastRemoteStructureSeenAt = seenAt
      if (
        'structuredWorkout' in normalizedPlanned &&
        hasStructuredWorkoutContent(existingRecord.structuredWorkout) &&
        areImportedStepsRemoved(existingRecord, normalizedPlanned)
      ) {
        Object.assign(updateData, buildStructureEditFields(null, 'REMOTE_IMPORT', seenAt), {
          structuredWorkout: Prisma.JsonNull,
          structureRevision: { increment: 1 },
          remoteStructureHash: null
        })
      } else if (
        existingRecord.syncConflict &&
        !existingRecord.modifiedLocally &&
        existingRecord.lastStructureEditSource === 'REMOTE_IMPORT'
      ) {
        updateData.syncConflict = false
        updateData.pendingRemoteStructuredWorkout = Prisma.DbNull
      }
    }
    return updateData
  }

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
        incrementRevision: false
      },
      normalizedPlanned
    )
    Object.assign(createData, accepted)
  }
  return createData
}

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
    return (
      comparable(event.name) === comparable(workout.title) &&
      String(event.start_date_local).slice(0, 10) === workout.date.toISOString().slice(0, 10) &&
      text(event.description) === text(payload.workout_doc || payload.description)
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
  const isNewConflict = fields.syncConflict === true && !existingRecord?.syncConflict
  const replacesPublished = Boolean(
    existingRecord && fields.structuredWorkout && isPublished(existingRecord)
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

/** Upsert Intervals planned workouts; avoids duplicate (userId, externalId) races. */
export async function persistIntervalsPlannedWorkoutImport(
  client: DbClient,
  options: {
    userId: string
    existingRecord: any | null | undefined
    normalizedPlanned: Record<string, any>
    sportSettings: any
    seenAt: Date
  }
) {
  const { userId, existingRecord, normalizedPlanned, sportSettings, seenAt } = options
  const externalId = normalizedPlanned.externalId

  if (existingRecord?.updatedAt) {
    // A bulk import reads the workouts before it starts, so this one may have been edited,
    // published or deleted meanwhile.
    const { count } = await client.plannedWorkout.updateMany({
      where: { id: existingRecord.id, updatedAt: existingRecord.updatedAt },
      data: await buildImportUpdate(client, options)
    })
    if (count > 0) return
    const latest = await client.plannedWorkout.findUnique({ where: { id: existingRecord.id } })
    if (!latest) return
    await client.plannedWorkout.updateMany({
      where: { id: latest.id },
      data: await buildImportUpdate(client, { ...options, existingRecord: latest })
    })
    return
  }

  if (existingRecord && existingRecord.externalId !== externalId) {
    await client.plannedWorkout.update({
      where: { id: existingRecord.id },
      data: await buildImportUpdate(client, {
        existingRecord,
        normalizedPlanned,
        sportSettings,
        seenAt
      })
    })
    return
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

  await client.plannedWorkout.upsert({
    where: { userId_externalId: { userId, externalId } },
    create: createData,
    update: await buildImportUpdate(client, {
      existingRecord: recordForUpdate,
      normalizedPlanned,
      sportSettings,
      seenAt
    })
  })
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
    /** Writes only while the structure still has this revision; otherwise `stale` is true. */
    expectedStructureRevision?: number
    tx?: DbClient
  }
) {
  const client = options.tx || prisma
  const previous = await client.plannedWorkout.findUnique({
    where: { id: options.plannedWorkoutId },
    select: { type: true, structuredWorkout: true }
  })
  options = { ...options, workoutType: options.workoutType ?? previous?.type }
  const { canonical, metrics, data } = buildCanonicalPlannedWorkoutWriteData(options)

  // A total that came from the replaced structure must not outlive it. A distance that was
  // planned without one (a weekly plan sets it on the session) stays.
  if (
    !metrics.distanceMeters &&
    computeMetrics(previous?.structuredWorkout, options).distanceMeters
  ) {
    data.distanceMeters = null
  }

  if (options.source === 'MANUAL_EDIT' && options.incrementRevision !== false) {
    await supersedeActiveStructureGenerationRuns(options.plannedWorkoutId, options.tx)
    ;(data as any).generationRevision = { increment: 1 }
  }

  if (options.expectedGenerationRevision !== undefined) {
    const result = await client.plannedWorkout.updateMany({
      where: {
        id: options.plannedWorkoutId,
        generationRevision: options.expectedGenerationRevision
      },
      data
    })
    return { canonical, metrics, stale: result.count === 0 }
  }

  try {
    const workout = await client.plannedWorkout.update({
      where: {
        id: options.plannedWorkoutId,
        ...(options.expectedStructureRevision !== undefined
          ? { structureRevision: options.expectedStructureRevision }
          : {})
      },
      data
    })
    return { canonical, metrics, stale: false, workout }
  } catch (error: any) {
    if (options.expectedStructureRevision === undefined || error?.code !== 'P2025') throw error
    return { canonical, metrics, stale: true }
  }
}

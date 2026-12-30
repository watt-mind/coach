import { getStructuredWorkoutStepDurationSec } from '../../shared/planned-step-scaling'
import { createHash } from 'node:crypto'
import { Prisma, type PlannedWorkout } from '@prisma/client'
import { enteredLoadMark, enteredLoadOf } from './template-load'

export {
  getStructuredWorkoutStepDurationSec,
  hasOnlySteps,
  moveMessagesWithSteps,
  scaleStructureToDuration
} from '../../shared/planned-step-scaling'

type StructureEditSource = 'USER' | 'AI' | 'REMOTE_IMPORT' | 'PUBLISH'

type PlannedWorkoutStructureState = {
  structuredWorkout?: unknown
  durationSec?: number | null
  modifiedLocally?: boolean | null
  lastStructureEditedAt?: Date | null
  lastStructurePublishedAt?: Date | null
  lastStructureEditSource?: string | null
  structureHash?: string | null
  remoteStructureHash?: string | null
  lastRemoteStructureSeenAt?: Date | null
}

// Structures hashed before these fields existed would otherwise look changed.
const UNHASHED_FIELDS = new Set(['prescribedBy', 'thresholdWatts', 'thresholdBpm'])

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson)
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .filter((key) => !UNHASHED_FIELDS.has(key))
      .sort()
      .reduce(
        (acc, key) => {
          acc[key] = sortJson((value as Record<string, unknown>)[key])
          return acc
        },
        {} as Record<string, unknown>
      )
  }
  return value
}

export function hasStructuredWorkoutContent(structuredWorkout: unknown): boolean {
  if (!structuredWorkout || typeof structuredWorkout !== 'object') return false
  const value = structuredWorkout as Record<string, unknown>

  for (const key of ['steps', 'exercises', 'blocks'] as const) {
    const entries = value[key]
    if (Array.isArray(entries) && entries.length > 0) return true
  }

  return false
}

export function durationMatches(expected: number, actual: number | null): boolean {
  if (!actual || expected <= 0) return false
  return Math.abs(actual - expected) <= Math.max(60, expected * 0.02)
}

export function computeStructuredWorkoutHash(structuredWorkout: unknown): string | null {
  if (!structuredWorkout || typeof structuredWorkout !== 'object') return null
  // The rating belongs to the athlete's thresholds, the mark to its load, and the numbers of a
  // pending version to its event. The steps have none of them.
  const {
    loadRating: _rating,
    isLoadHandSet: _handSet,
    remoteNumbers: _numbers,
    ...structure
  } = structuredWorkout as Record<string, unknown>
  const normalized = JSON.stringify(sortJson(structure))
  return createHash('sha256').update(normalized).digest('hex')
}

/** Ends a conflict. Only the athlete's choice may do that, or an import that leaves no choice. */
export const CONFLICT_CLOSED = {
  syncConflict: false,
  pendingRemoteStructuredWorkout: Prisma.DbNull
}

/** An edit here leaves an open conflict to the athlete; accepting the remote version ends it. */
export function buildStructureEditFields(
  structuredWorkout: unknown,
  source: StructureEditSource,
  now = new Date()
) {
  return {
    structuredWorkout: structuredWorkout as any,
    modifiedLocally: source !== 'REMOTE_IMPORT',
    lastStructureEditedAt: now,
    lastStructureEditSource: source,
    structureHash: computeStructuredWorkoutHash(structuredWorkout),
    ...(source === 'REMOTE_IMPORT' && CONFLICT_CLOSED)
  }
}

/** The settings that the steps were generated with, which no longer count for another sport. */
export const NO_GENERATION_SETTINGS = {
  lastGenerationSettingsSnapshot: Prisma.DbNull,
  createdFromSettingsSnapshot: Prisma.DbNull
}

/** Removes a session's executable structure, as when it becomes a rest day. */
export function buildStructureClearFields(now = new Date()) {
  return {
    structuredWorkout: Prisma.JsonNull,
    ...NO_GENERATION_SETTINGS,
    distanceMeters: null,
    workIntensity: null,
    lastStructureEditedAt: now,
    lastStructureEditSource: 'AI',
    structureHash: null,
    structureRevision: { increment: 1 },
    // A generation still running for the old session must not write it back.
    generationRevision: { increment: 1 }
  }
}

export function buildStructurePublishFields(structuredWorkout: unknown, now = new Date()) {
  const structureHash = computeStructuredWorkoutHash(structuredWorkout)
  return {
    modifiedLocally: false,
    lastStructurePublishedAt: now,
    lastStructureEditSource: 'PUBLISH',
    syncConflict: false,
    pendingRemoteStructuredWorkout: Prisma.DbNull,
    ...(structureHash ? { structureHash } : {})
  }
}

/**
 * Matches a workout only while it is still the version that was published. Edits of these fields do
 * not all raise the revision, and `updatedAt` also changes when the publication saves an event id.
 * With an open conflict, only the athlete decides which version is the right one.
 */
export function publishedVersionWhere(
  workout: Pick<
    PlannedWorkout,
    | 'id'
    | 'userId'
    | 'structureRevision'
    | 'date'
    | 'startTime'
    | 'title'
    | 'description'
    | 'type'
    | 'durationSec'
    | 'tss'
  >
) {
  return {
    id: workout.id,
    userId: workout.userId,
    structureRevision: workout.structureRevision,
    date: workout.date,
    startTime: workout.startTime,
    title: workout.title,
    description: workout.description,
    type: workout.type,
    durationSec: workout.durationSec,
    tss: workout.tss,
    syncConflict: false
  } satisfies Prisma.PlannedWorkoutWhereInput
}

/**
 * Saves the event that a publication returned as the one seen last. An import compares events with
 * it to tell what the athlete changed in Intervals.icu afterwards.
 */
export function buildPublishedEventFields(event: any, publishedAt: Date, previous: unknown) {
  // Without the text, what Intervals.icu has afterwards would look like a change.
  if (!event?.id || !event.start_date_local || event.description === undefined) return {}
  const enteredLoad = enteredLoadOf(previous)
  return {
    rawJson: enteredLoad === undefined ? event : { ...event, ...enteredLoadMark(enteredLoad) },
    lastRemoteStructureSeenAt: publishedAt,
    remoteStructureHash: null
  }
}

export function buildRemoteStructureCreateFields(structuredWorkout: unknown, now = new Date()) {
  return {
    modifiedLocally: false,
    lastStructureEditedAt: now,
    lastStructureEditSource: 'REMOTE_IMPORT',
    lastRemoteStructureSeenAt: now,
    structureHash: computeStructuredWorkoutHash(structuredWorkout),
    remoteStructureHash: computeStructuredWorkoutHash(structuredWorkout),
    syncConflict: false,
    pendingRemoteStructuredWorkout: Prisma.DbNull
  }
}

export function shouldAcceptRemoteStructure(
  local: PlannedWorkoutStructureState | null | undefined,
  remoteStructuredWorkout: unknown
) {
  if (!remoteStructuredWorkout || typeof remoteStructuredWorkout !== 'object') {
    return { accept: false, reason: 'remote_missing_structure' as const }
  }

  if (!local) {
    return { accept: true, reason: 'new_local_record' as const }
  }

  if (
    !hasStructuredWorkoutContent(local.structuredWorkout) &&
    hasStructuredWorkoutContent(remoteStructuredWorkout)
  ) {
    return { accept: true, reason: 'local_missing_structure' as const }
  }

  const remoteHash = computeStructuredWorkoutHash(remoteStructuredWorkout)
  if (remoteHash && remoteHash === local.structureHash) {
    return { accept: false, reason: 'same_hash' as const }
  }

  // An edit made here is no conflict while the event is still the one the last import saw. After a
  // publication the event should have changed, so the old one says nothing.
  if (
    local.modifiedLocally &&
    remoteHash &&
    remoteHash === local.remoteStructureHash &&
    local.lastRemoteStructureSeenAt &&
    (!local.lastStructurePublishedAt ||
      local.lastRemoteStructureSeenAt >= local.lastStructurePublishedAt)
  ) {
    return { accept: false, reason: 'remote_unchanged' as const }
  }

  const plannedDurationSec = Number(local.durationSec || 0)
  // Workouts saved by earlier releases have a duration without the rests at the wall.
  const isLocalDuration = [true, false].some((wallRests) =>
    durationMatches(
      plannedDurationSec,
      getStructuredWorkoutStepDurationSec(local.structuredWorkout, { wallRests })
    )
  )
  const remoteDurationSec = getStructuredWorkoutStepDurationSec(remoteStructuredWorkout)
  const isUserManualEdit = local.modifiedLocally && local.lastStructureEditSource === 'USER'
  if (
    !isUserManualEdit &&
    plannedDurationSec > 0 &&
    !isLocalDuration &&
    durationMatches(plannedDurationSec, remoteDurationSec)
  ) {
    return { accept: true, reason: 'local_structure_duration_mismatch' as const }
  }

  if (local.modifiedLocally) {
    return { accept: false, reason: 'local_modified' as const }
  }

  if (
    local.lastStructureEditSource !== 'REMOTE_IMPORT' &&
    local.lastStructureEditedAt &&
    (!local.lastStructurePublishedAt ||
      local.lastStructureEditedAt > local.lastStructurePublishedAt)
  ) {
    return { accept: false, reason: 'local_unpublished_changes' as const }
  }

  return { accept: true, reason: 'remote_newer_or_local_clean' as const }
}

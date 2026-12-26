import { plannedStepReps } from '../../shared/planned-step-traversal'
import { expandWallRests } from '../../shared/planned-wall-rests'
import { createHash } from 'node:crypto'
import { Prisma, type PlannedWorkout } from '@prisma/client'
import { hasKnownStepDurations } from './structured-workout-persistence'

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

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson)
  if (value && typeof value === 'object') {
    return (
      Object.keys(value as Record<string, unknown>)
        // Structures hashed before the field existed would otherwise look changed.
        .filter((key) => key !== 'prescribedBy')
        .sort()
        .reduce(
          (acc, key) => {
            acc[key] = sortJson((value as Record<string, unknown>)[key])
            return acc
          },
          {} as Record<string, unknown>
        )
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

/** Seconds that the steps take, with the rests that a step carries (`restSeconds`) unless left out. */
export function getStructuredWorkoutStepDurationSec(
  structuredWorkout: unknown,
  { wallRests = true } = {}
): number | null {
  if (!structuredWorkout || typeof structuredWorkout !== 'object') return null

  const readPositiveInt = (value: unknown): number => {
    const numeric = Number(value)
    return Number.isFinite(numeric) && numeric > 0 ? Math.trunc(numeric) : 0
  }

  const walk = (steps: unknown): number => {
    if (!Array.isArray(steps)) return 0

    return steps.reduce((total, step) => {
      if (!step || typeof step !== 'object') return total
      const value = step as Record<string, unknown>
      const reps = plannedStepReps(value)
      const nestedDuration = walk(value.steps)
      const ownDuration =
        nestedDuration || readPositiveInt(value.durationSeconds) || readPositiveInt(value.duration)

      return total + ownDuration * reps
    }, 0)
  }

  const { steps } = structuredWorkout as Record<string, unknown>
  const duration = walk(wallRests ? expandWallRests(steps) : steps)
  return duration > 0 ? duration : null
}

export function durationMatches(expected: number, actual: number | null): boolean {
  if (!actual || expected <= 0) return false
  return Math.abs(actual - expected) <= Math.max(60, expected * 0.02)
}

export function computeStructuredWorkoutHash(structuredWorkout: unknown): string | null {
  if (!structuredWorkout || typeof structuredWorkout !== 'object') return null
  const normalized = JSON.stringify(sortJson(structuredWorkout))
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

const STEP_LENGTHS = [
  'durationSeconds',
  'duration',
  'distance',
  'restSeconds',
  'sendoffSeconds'
] as const

/**
 * Moves the seconds that rounding each step added or lost, so that the steps add up to the session
 * again. A repeated step counts once for each repetition; a rest smaller than the least repeated
 * step stays.
 */
function settleRounding(steps: any[], durationSec: number) {
  const leaves: { step: any; times: number }[] = []
  const collect = (list: any[], times: number) => {
    for (const step of list) {
      const count = times * plannedStepReps(step)
      if (step.steps?.length) collect(step.steps, count)
      else leaves.push({ step, times: count })
    }
  }
  collect(steps, 1)

  let missing = durationSec - (getStructuredWorkoutStepDurationSec({ steps }) || 0)
  const lengthOf = (step: any) => Number(step.durationSeconds || step.duration)
  const lengthen = ({ step, times }: (typeof leaves)[number], limit: number) => {
    const wanted = Math.trunc(missing / times)
    const seconds = Math.max(1 - lengthOf(step), -limit, Math.min(limit, wanted))
    if (!seconds) return
    for (const key of ['durationSeconds', 'duration']) {
      if (Number(step[key]) > 0) step[key] += seconds
    }
    missing -= seconds * times
  }
  leaves.sort((a, b) => b.times - a.times || lengthOf(b.step) - lengthOf(a.step))
  leaves.forEach((leaf) => lengthen(leaf, 1))
  leaves.reverse().forEach((leaf) => lengthen(leaf, Infinity))
}

/** Whether a session has steps, as opposed to exercises, so that its length is that of the steps. */
export function hasOnlySteps(structuredWorkout: unknown) {
  const structure = structuredWorkout as Record<string, any> | null | undefined
  return Boolean(
    structure?.steps?.length && !structure.exercises?.length && !structure.blocks?.length
  )
}

/**
 * The steps of a session whose planned duration changed, stretched in proportion as the step editor
 * does it. Null when they stay as they are: they add up to the new duration already, or their
 * duration does not tell the one of the session (exercises, or no duration to compare with).
 */
export function scaleStructureToDuration(
  structuredWorkout: unknown,
  currentDurationSec: number | null | undefined,
  durationSec: number
): Prisma.InputJsonObject | null {
  if (!hasOnlySteps(structuredWorkout)) return null
  const structure = structuredWorkout as Record<string, any>

  const stepsTotal = hasKnownStepDurations(structure, {
    refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
    fallbackOrder: []
  })
    ? getStructuredWorkoutStepDurationSec(structure)
    : null
  if (stepsTotal === durationSec) return null
  const from = stepsTotal || currentDurationSec
  if (!from) return null

  const factor = durationSec / from
  const scale = (step: any): any => {
    const scaled = { ...step }
    for (const key of STEP_LENGTHS) {
      if (Number(step[key]) > 0) scaled[key] = Math.max(1, Math.round(Number(step[key]) * factor))
    }
    if (Array.isArray(step.steps)) scaled.steps = step.steps.map(scale)
    return scaled
  }
  const steps = structure.steps.map(scale)
  if (stepsTotal) settleRounding(steps, durationSec)
  // An import saves the length of the session next to its steps.
  return moveMessagesWithSteps(structure, {
    ...structure,
    ...(Number(structure.duration) > 0 && { duration: durationSec }),
    steps
  })
}

/** Seconds of every step in the order in which they are done, or null when one is unknown. */
function listStepSeconds(structure: any): number[] | null {
  const walk = (steps: any[]): number[] =>
    steps.flatMap((step) => {
      const once = step?.steps?.length
        ? walk(step.steps)
        : [Number(step?.durationSeconds || step?.duration) || 0]
      return Array.from({ length: plannedStepReps(step) }, () => once).flat()
    })
  const steps = expandWallRests(structure?.steps)
  const seconds = Array.isArray(steps) ? walk(steps) : []
  return seconds.length && seconds.every((value) => value > 0) ? seconds : null
}

/**
 * Keeps each timed message at the same point of its step when steps get longer or shorter. After
 * steps were added or removed it is not known which one a message belongs to, so it stays.
 */
export function moveMessagesWithSteps<T extends object>(previous: unknown, next: T): T {
  const { messages } = next as any
  if (!Array.isArray(messages) || !messages.length) return next
  const before = listStepSeconds(previous)
  const after = listStepSeconds(next)
  if (!before || !after || before.length !== after.length) return next
  if (before.every((seconds, index) => seconds === after[index])) return next

  const move = (timestamp: number) => {
    let start = 0
    let newStart = 0
    for (const [index, seconds] of before.entries()) {
      if (timestamp < start + seconds) {
        return Math.round(newStart + ((timestamp - start) * after[index]!) / seconds)
      }
      start += seconds
      newStart += after[index]!
    }
    return Math.round(newStart + timestamp - start)
  }
  return {
    ...next,
    messages: messages.map((message: any) =>
      Number.isFinite(message?.timestamp)
        ? { ...message, timestamp: move(message.timestamp) }
        : message
    )
  }
}

/** Removes a session's executable structure, as when it becomes a rest day. */
export function buildStructureClearFields(now = new Date()) {
  return {
    structuredWorkout: Prisma.JsonNull,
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
export function buildPublishedEventFields(event: any, publishedAt: Date) {
  // Without the text, what Intervals.icu has afterwards would look like a change.
  if (!event?.id || !event.start_date_local || event.description === undefined) return {}
  return { rawJson: event, lastRemoteStructureSeenAt: publishedAt, remoteStructureHash: null }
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

import type { Event, Integration, PlannedWorkout, Prisma } from '@prisma/client'
import { prisma } from './db'
import {
  updateIntervalsPlannedWorkout,
  createIntervalsPlannedWorkout,
  deleteIntervalsPlannedWorkout,
  updateIntervalsEvent,
  createIntervalsEvent,
  deleteIntervalsEvent,
  isIntervalsEventId
} from './intervals'
import {
  buildPublishedEventFields,
  buildStructurePublishFields,
  publishedVersionWhere
} from './planned-workout-structure-sync'
import { savePublishedEvent } from './canonical-planned-workout-write'
import { buildIntervalsSyncPayload } from './planned-workout-sync-payload'
import {
  eventAccount,
  findEventToAdopt,
  isHeldBySkip,
  PUBLISHED_EVENT_TARGETS
} from './published-event'
import { PublishLockBusyError, withPlannedWorkoutPublishLock } from './planned-workout-publish-lock'
import { plannedWorkoutPublishRepository } from './repositories/plannedWorkoutPublishRepository'

/** Why a queued change failed while the athlete was disconnected. */
export const NO_INTEGRATION_ERROR = 'No Intervals.icu integration found'

/** Whether the athlete lets planned workouts be sent. Removals do not depend on this setting. */
function isPlannedWorkoutSyncOn({ settings }: Pick<Integration, 'settings'>) {
  return (settings as Record<string, any> | null)?.importPlannedWorkouts !== false
}

/**
 * Remembers what was deleted while the athlete was disconnected, so that an import after the next
 * connection does not bring it back.
 */
async function queueRemoval(
  userId: string,
  entityType: 'planned_workout' | 'racing_event',
  { id, externalId, rawJson }: { id: string; externalId?: string | null; rawJson?: unknown }
) {
  if (!isIntervalsEventId(externalId)) return
  await queueSyncOperation({
    userId,
    entityType,
    entityId: id,
    operation: 'DELETE',
    payload: { id, externalId, ...eventAccount(rawJson) },
    error: NO_INTEGRATION_ERROR
  })
}

function isIntervalsMissingEventError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('Intervals API error: 404') || message.includes('Event not found')
}

async function resolvePlannedWorkoutStructureRevision(
  entityType: string,
  entityId: string,
  payload: any
): Promise<number | null> {
  if (entityType !== 'planned_workout') return null
  if (typeof payload?.structureRevision === 'number') return payload.structureRevision
  const current = await prisma.plannedWorkout.findUnique({
    where: { id: entityId },
    select: { structureRevision: true }
  })
  return current?.structureRevision ?? null
}

/** Records an updated event. Returns false when the workout was deleted meanwhile. */
async function recordUpdatedWorkout(workoutId: string, externalId: string) {
  const { count } = await plannedWorkoutPublishRepository.markUpdated(
    workoutId,
    'intervals',
    externalId
  )
  if (count > 0) return true
  return (await prisma.plannedWorkout.count({ where: { id: workoutId } })) > 0
}

/**
 * Marks a workout as published, unless it was edited meanwhile: then the newer edit still has to be
 * published. Returns whether it was marked.
 */
async function markPublished(sent: PlannedWorkout, event: any, publishedAt: Date) {
  const mark = async (where: Prisma.PlannedWorkoutWhereInput) => {
    const { count } = await prisma.plannedWorkout.updateMany({
      where,
      data: {
        ...buildStructurePublishFields(sent.structuredWorkout, publishedAt),
        ...buildPublishedEventFields(event, publishedAt, sent.rawJson),
        syncStatus: 'SYNCED',
        lastSyncedAt: publishedAt,
        syncError: null
      }
    })
    return count > 0
  }
  const version = publishedVersionWhere(sent)
  if (await mark(version)) return true
  if (!(await savePublishedEvent(sent.id, event, publishedAt))) return false
  // The import wrote these the way Intervals.icu has them.
  const { startTime: _startTime, description: _description, type: _type, ...rest } = version
  return await mark(rest)
}

/** Leaves one publication of a workout in the queue, until what it waits for has happened. */
async function queueHeldPublication(userId: string, workout: PlannedWorkout, operation: string) {
  const { count } = await prisma.syncQueue.updateMany({
    where: {
      userId,
      entityType: 'planned_workout',
      entityId: workout.id,
      operation: { in: ['CREATE', 'UPDATE'] },
      status: 'PENDING'
    },
    data: { structureRevision: workout.structureRevision, attempts: 0 }
  })
  if (count > 0) return
  await queueSyncOperation({
    userId,
    entityType: 'planned_workout',
    entityId: workout.id,
    operation,
    structureRevision: workout.structureRevision,
    payload: { id: workout.id, externalId: workout.externalId }
  })
}

/**
 * Stores the event that only the publish target of a workout names, so that a publication updates it
 * instead of creating a second one. Call it under the publication lock.
 */
async function withAdoptedEvent<T extends Parameters<typeof findEventToAdopt>[1] & { id: string }>(
  workout: T
): Promise<T> {
  const externalId = await findEventToAdopt(prisma, workout)
  if (!externalId) return workout
  await prisma.plannedWorkout.updateMany({ where: { id: workout.id }, data: { externalId } })
  return { ...workout, externalId }
}

/** What to send for a workout as it is saved now. */
async function buildLatestSyncPayload(userId: string, workoutData: any, current: PlannedWorkout) {
  const payload = await buildIntervalsSyncPayload(userId, current).catch((error) => {
    // A caller that sends no structure must not fail because of a stored one.
    if (workoutData.workout_doc) throw error
    return buildIntervalsSyncPayload(userId, { ...current, structuredWorkout: null })
  })
  return {
    ...payload,
    type: payload.type || workoutData.type,
    // The callers that send a default duration do so for a workout without one.
    durationSec: payload.durationSec ?? workoutData.durationSec,
    structureRevision: current.structureRevision
  }
}

type IntervalsSyncResult = {
  success: boolean
  synced: boolean
  message?: string
  error?: string
  result?: any
  /** When the published version was marked as such. */
  publishedAt?: Date
  /** The workout was edited while it was being published, so it still waits for publication. */
  isOutdated?: boolean
}

/**
 * Sync a planned workout to Intervals.icu with retry logic. Creating and updating send the saved
 * workout, not `workoutData`, so that an older request cannot overwrite a newer one.
 * Returns success status and any error messages
 */
export async function syncPlannedWorkoutToIntervals(
  operation: 'CREATE' | 'UPDATE' | 'DELETE',
  workoutData: any,
  userId: string
): Promise<IntervalsSyncResult> {
  try {
    // Get Intervals.icu integration
    const integration = await prisma.integration.findFirst({
      where: {
        userId,
        provider: 'intervals'
      }
    })

    if (!integration) {
      if (operation === 'DELETE') await queueRemoval(userId, 'planned_workout', workoutData)
      return {
        success: true,
        synced: false,
        message: 'No Intervals.icu integration found. Saved locally only.'
      }
    }

    if (operation === 'DELETE') {
      return await publishWorkoutChange(integration, operation, workoutData, userId)
    }
    if (!isPlannedWorkoutSyncOn(integration)) {
      return {
        success: true,
        synced: false,
        message: 'Saved locally. The sync of planned workouts with Intervals.icu is off.'
      }
    }
    return await withPlannedWorkoutPublishLock(workoutData.id, async () => {
      let current = await prisma.plannedWorkout.findUnique({
        where: { id: workoutData.id },
        include: { publishTargets: PUBLISHED_EVENT_TARGETS }
      })
      if (!current) {
        return { success: true, synced: false, message: 'The workout was deleted.' }
      }
      if (current.syncConflict) {
        await queueHeldPublication(userId, current, operation)
        return {
          success: true,
          synced: false,
          message: 'Saved locally. Resolve the sync conflict to publish it to Intervals.icu.'
        }
      }
      if (isHeldBySkip(current)) {
        await queueHeldPublication(userId, current, operation)
        return {
          success: true,
          synced: false,
          message: 'Saved locally. A skipped workout is not published to Intervals.icu.'
        }
      }
      current = await withAdoptedEvent(current)
      workoutData = await buildLatestSyncPayload(userId, workoutData, current)
      const published = await publishWorkoutChange(integration, operation, workoutData, userId)
      if (!published.synced) return published

      const publishedAt = new Date()
      const isMarked = await markPublished(current, published.result, publishedAt)
      return { ...published, publishedAt, isOutdated: !isMarked }
    })
  } catch (error: any) {
    console.error(`Failed to sync workout ${operation} to Intervals.icu:`, error.message)

    const structureRevision = await resolvePlannedWorkoutStructureRevision(
      'planned_workout',
      workoutData.id,
      workoutData
    )
    const payload = structureRevision === null ? workoutData : { ...workoutData, structureRevision }

    await queueSyncOperation({
      userId,
      entityType: 'planned_workout',
      entityId: workoutData.id,
      operation,
      payload,
      structureRevision,
      error: error.message
    })

    return {
      success: true,
      synced: false,
      message: 'Saved locally. Will sync to Intervals.icu automatically.',
      error: error.message
    }
  }
}

/** Sends one change to Intervals.icu and records the event. Throws when that fails. */
async function publishWorkoutChange(
  integration: Integration,
  operation: 'CREATE' | 'UPDATE' | 'DELETE',
  workoutData: any,
  userId: string
): Promise<IntervalsSyncResult> {
  let result: any
  let created = false

  // A workout that has an event already is updated, also when that event is gone by now.
  if (operation === 'CREATE' && isIntervalsEventId(workoutData.externalId)) operation = 'UPDATE'

  switch (operation) {
    case 'CREATE':
      result = await createIntervalsPlannedWorkout(integration, workoutData)
      created = true
      break
    case 'UPDATE':
      // If externalId is local (non-numeric), we can't update it on Intervals.
      if (!isIntervalsEventId(workoutData.externalId)) {
        return {
          success: true,
          synced: false,
          message: 'Skipped Intervals sync for local-only workout (non-numeric ID).'
        }
      }
      try {
        result = await updateIntervalsPlannedWorkout(
          integration,
          workoutData.externalId,
          workoutData
        )
      } catch (error) {
        if (!isIntervalsMissingEventError(error)) {
          throw error
        }

        result = await createIntervalsPlannedWorkout(integration, workoutData)
        created = true
      }
      break
    case 'DELETE':
      // If externalId is local (non-numeric), it doesn't exist on Intervals.
      if (!isIntervalsEventId(workoutData.externalId)) {
        return {
          success: true,
          synced: false,
          message: 'Local workout deleted locally. Skipped Intervals sync.'
        }
      }
      result = await deleteIntervalsPlannedWorkout(integration, workoutData.externalId)
      break
    default:
      throw new Error(`Unknown operation: ${operation}`)
  }

  if (operation !== 'DELETE' && workoutData.id && result?.id) {
    const externalId = String(result.id)
    // A retry would publish the deleted workout once more.
    const deleted: IntervalsSyncResult = {
      success: true,
      synced: false,
      message: 'The workout was deleted. Removed it from Intervals.icu.'
    }
    if (created) {
      try {
        await saveCreatedWorkoutEventId(integration, workoutData.id, externalId)
      } catch (error: any) {
        if (error?.code === 'P2025') return deleted
        throw error
      }
    } else if (!(await recordUpdatedWorkout(workoutData.id, externalId))) {
      await syncPlannedWorkoutToIntervals('DELETE', { id: workoutData.id, externalId }, userId)
      return deleted
    }
  }

  return {
    success: true,
    synced: true,
    result,
    message: 'Synced to Intervals.icu successfully'
  }
}

type PlannedWorkoutForAutoUpload = {
  id: string
  userId: string
  externalId: string
  date: Date
  startTime?: string | null
  title: string
  description?: string | null
  type?: string | null
  durationSec?: number | null
  tss?: number | null
  managedBy?: string | null
}

export async function autoUploadPlannedWorkoutToIntervalsIfEnabled(
  workout: PlannedWorkoutForAutoUpload
): Promise<{ attempted: boolean; synced: boolean; error?: string; publishedAt?: Date }> {
  // A rest day has nothing to publish
  if (workout.type === 'Rest') {
    return { attempted: false, synced: false }
  }

  const integration = await prisma.integration.findFirst({
    where: {
      userId: workout.userId,
      provider: 'intervals'
    },
    select: {
      id: true,
      settings: true
    }
  })

  if (!integration) {
    return { attempted: false, synced: false }
  }

  if (!isPlannedWorkoutSyncOn(integration)) {
    return { attempted: false, synced: false }
  }

  const syncResult = await syncPlannedWorkoutToIntervals(
    'CREATE',
    {
      id: workout.id,
      externalId: workout.externalId,
      date: workout.date,
      startTime: workout.startTime || undefined,
      title: workout.title,
      description: workout.description || '',
      type: workout.type || 'Ride',
      // Only a missing duration gets the default: an explicit zero stays zero
      durationSec: workout.durationSec ?? 3600,
      tss: workout.tss ?? undefined,
      managedBy: workout.managedBy || undefined
    },
    workout.userId
  )

  try {
    await prisma.plannedWorkout.update({
      where: { id: workout.id },
      data: {
        ...(!syncResult.isOutdated && {
          syncStatus: syncResult.synced ? 'SYNCED' : 'PENDING',
          lastSyncedAt: syncResult.synced ? (syncResult.publishedAt ?? new Date()) : undefined
        }),
        syncError: syncResult.error || null,
        ...(syncResult.synced &&
          syncResult.result?.id && {
            externalId: String(syncResult.result.id)
          })
      }
    })
  } catch (error: any) {
    if (error?.code !== 'P2025') throw error
    // The workout was replaced while it was being published: take the event back.
    if (syncResult.synced && syncResult.result?.id) {
      await removeReplacedPlannedWorkoutsFromIntervals(workout.userId, [
        { id: workout.id, externalId: String(syncResult.result.id) }
      ])
    }
  }

  return {
    attempted: true,
    synced: syncResult.synced,
    error: syncResult.error,
    publishedAt: syncResult.publishedAt
  }
}

/**
 * Remove the events that Coach Watts published for workouts that have just been replaced or deleted
 * locally. This does not depend on the setting for planned workouts.
 * Failed deletions are queued for retry; this never throws.
 */
export async function removeReplacedPlannedWorkoutsFromIntervals(
  userId: string,
  workouts: { id: string; externalId: string }[]
): Promise<void> {
  const published = workouts.filter((w) => isIntervalsEventId(w.externalId))
  if (published.length === 0) return

  for (const workout of published) {
    try {
      await syncPlannedWorkoutToIntervals('DELETE', workout, userId)
    } catch (error) {
      console.error(`Failed to remove replaced workout ${workout.id} from Intervals.icu:`, error)
    }
  }
}

/**
 * Stores the ID of a race that has just been created on Intervals.icu, also on its workout on the
 * calendar, or takes the race back.
 */
async function saveCreatedRaceId(integration: Integration, race: Event, externalId: string) {
  const data = { externalId, source: 'intervals' }
  const { updatedAt } = race
  try {
    await prisma.$transaction(async (tx) => {
      // The workout first, the lock order of the other changes of a race.
      if (isIntervalsEventId(race.externalId)) {
        const workout = { userId: race.userId, externalId: race.externalId }
        await tx.plannedWorkoutPublishTarget.updateMany({
          where: { provider: 'intervals', plannedWorkout: workout },
          data: { externalId, createdByCoachWatts: true }
        })
        await tx.plannedWorkout.updateMany({ where: workout, data: { externalId } })
      }
      // The ID is no edit, so a form that shows this version can still be saved.
      const { count } = await tx.event.updateMany({
        where: { id: race.id, updatedAt },
        data: { ...data, updatedAt }
      })
      // It was edited meanwhile, or deleted.
      if (count === 0) await tx.event.update({ where: { id: race.id }, data })
    })
  } catch (error) {
    // Nothing local points at the new event, and the retry creates another one.
    try {
      await deleteIntervalsEvent(integration, externalId)
    } catch (cleanupError) {
      console.error(`Failed to take back Intervals.icu event ${externalId}:`, cleanupError)
    }
    throw error
  }
}

/**
 * Sends a race as it is saved now and marks that version as published. Like a planned workout, one
 * whose event is gone from Intervals.icu gets a new one. Returns null when there is nothing to
 * send: the race was deleted, or it belongs to another source.
 */
async function publishRace(integration: Integration, eventId: string) {
  const race = await prisma.event.findUnique({ where: { id: eventId } })
  if (!race || (race.source && race.source !== 'intervals')) return null

  let result: any
  let isMissing = !isIntervalsEventId(race.externalId)
  if (isIntervalsEventId(race.externalId)) {
    try {
      result = await updateIntervalsEvent(integration, race.externalId, race as any)
    } catch (error) {
      if (!isIntervalsMissingEventError(error)) throw error
      isMissing = true
    }
  }
  if (isMissing) {
    result = await createIntervalsEvent(integration, race as any)
    const externalId = String(result?.id ?? '')
    if (!isIntervalsEventId(externalId)) throw new Error('Intervals.icu returned no event ID')
    await saveCreatedRaceId(integration, race, externalId)
  }

  // A newer edit still has to be published.
  const { updatedAt } = race
  await prisma.event.updateMany({
    where: { id: race.id, updatedAt },
    data: { syncStatus: 'SYNCED', syncError: null, updatedAt }
  })
  return { result }
}

/**
 * Sync a racing event to Intervals.icu with retry logic. Creating and updating send the saved
 * race, not `eventData`, so that an older request cannot overwrite a newer one.
 */
export async function syncEventToIntervals(
  operation: 'CREATE' | 'UPDATE' | 'DELETE',
  eventData: any,
  userId: string
): Promise<{ success: boolean; synced: boolean; message?: string; error?: string; result?: any }> {
  try {
    const integration = await prisma.integration.findFirst({
      where: { userId, provider: 'intervals' }
    })

    if (!integration) {
      if (operation === 'DELETE') await queueRemoval(userId, 'racing_event', eventData)
      return {
        success: true,
        synced: false,
        message: 'No Intervals.icu integration found. Saved locally only.'
      }
    }

    if (operation !== 'DELETE') {
      const published = await withPlannedWorkoutPublishLock(eventData.id, () =>
        publishRace(integration, eventData.id)
      )
      return published
        ? {
            success: true,
            synced: true,
            result: published.result,
            message: 'Synced to Intervals.icu successfully'
          }
        : { success: true, synced: false, message: 'Skipped sync for local-only event.' }
    }

    if (!isIntervalsEventId(eventData.externalId)) {
      return {
        success: true,
        synced: false,
        message: 'Local event deleted locally. Skipped sync.'
      }
    }
    return {
      success: true,
      synced: true,
      result: await deleteIntervalsEvent(integration, eventData.externalId),
      message: 'Synced to Intervals.icu successfully'
    }
  } catch (error: any) {
    console.error(`Failed to sync event ${operation} to Intervals.icu:`, error.message)

    await queueSyncOperation({
      userId,
      entityType: 'racing_event',
      entityId: eventData.id,
      operation,
      payload: eventData,
      error: error.message
    })
    if (operation !== 'DELETE' && eventData.syncStatus !== 'PENDING') {
      // Until then an import must not bring the old version back.
      await prisma.event.updateMany({
        where: { id: eventData.id, userId },
        data: { syncStatus: 'PENDING' }
      })
    }

    return {
      success: true,
      synced: false,
      message: 'Saved locally. Will sync to Intervals.icu automatically.',
      error: error.message
    }
  }
}

/**
 * Queue a sync operation for later retry
 */
export async function queueSyncOperation(data: {
  userId: string
  entityType: string
  entityId: string
  operation: string
  payload: any
  structureRevision?: number | null
  error?: string
}): Promise<void> {
  try {
    await prisma.syncQueue.create({
      data: {
        userId: data.userId,
        entityType: data.entityType,
        entityId: data.entityId,
        operation: data.operation,
        structureRevision: data.structureRevision ?? data.payload?.structureRevision ?? null,
        payload: data.payload,
        status: 'PENDING',
        error: data.error,
        attempts: 0
      }
    })
    console.log(`Queued ${data.operation} operation for ${data.entityType} ${data.entityId}`)
  } catch (error) {
    console.error('Failed to queue sync operation:', error)
    throw error
  }
}

/** Queues the removal of a published workout after a failed attempt. */
export async function queuePlannedWorkoutRemoval(
  userId: string,
  workoutId: string,
  externalId: string,
  error: unknown,
  account: ReturnType<typeof eventAccount> = {}
) {
  await queueSyncOperation({
    userId,
    entityType: 'planned_workout',
    entityId: workoutId,
    operation: 'DELETE',
    payload: { id: workoutId, externalId, ...account },
    error: error instanceof Error ? error.message : String(error)
  })
}

/** Nested write that records an event as created by Coach Watts. */
export function intervalsPublishTarget(workoutId: string, externalId: string) {
  const provider = 'intervals'
  const data = {
    externalId,
    createdByCoachWatts: true,
    status: 'SYNCED',
    error: null,
    lastSyncedAt: new Date()
  }
  return {
    upsert: {
      where: { plannedWorkoutId_provider: { plannedWorkoutId: workoutId, provider } },
      create: { provider, ...data },
      update: data
    }
  }
}

/**
 * Points a workout at the event that has just been created for it. An imported race follows, or the
 * next import would replace it with a new one without its goals.
 */
export async function linkCreatedEvent(
  where: { id: string; userId?: string },
  externalId: string,
  data: Prisma.PlannedWorkoutUpdateInput = {}
) {
  const linked = {
    where,
    data: { ...data, externalId, publishTargets: intervalsPublishTarget(where.id, externalId) }
  }
  const before = await prisma.plannedWorkout.findUnique({
    where,
    select: { userId: true, externalId: true }
  })
  if (!isIntervalsEventId(before?.externalId)) {
    await prisma.plannedWorkout.update(linked)
    return
  }
  await prisma.$transaction(async (tx) => {
    await tx.plannedWorkout.update(linked)
    // Without Prisma, `updatedAt` stays: the ID is no edit.
    await tx.$executeRaw`
      UPDATE "Event" SET "externalId" = ${externalId}
      WHERE "userId" = ${before!.userId} AND "source" = 'intervals'
        AND "externalId" = ${before!.externalId}`
  })
}

/** Stores the ID of an event that has just been created, or takes the event back. */
async function saveCreatedWorkoutEventId(
  integration: Integration,
  workoutId: string,
  externalId: string
) {
  try {
    await linkCreatedEvent({ id: workoutId }, externalId, { syncError: null })
  } catch (error) {
    // Nothing local points at the new event, and the retry creates another one if needed.
    try {
      await deleteIntervalsPlannedWorkout(integration, externalId)
    } catch (cleanupError) {
      console.error(`Failed to take back Intervals.icu event ${externalId}:`, cleanupError)
      if (!isIntervalsMissingEventError(cleanupError)) {
        await queueSyncOperation({
          userId: integration.userId,
          entityType: 'planned_workout',
          entityId: workoutId,
          operation: 'DELETE',
          payload: { id: workoutId, externalId }
        }).catch(() => {}) // Logged there; the first error is the one to report.
      }
    }
    throw error
  }
}

const MAX_SYNC_ATTEMPTS = 3

function syncQueueClaim(queueItem: any) {
  return {
    id: queueItem.id,
    status: queueItem.status ?? 'PENDING',
    lastAttempt: queueItem.lastAttempt ?? null,
    attempts: queueItem.attempts
  }
}

/**
 * Process a single sync queue item
 */
export async function processSyncQueueItem(queueItem: any): Promise<boolean> {
  const isPublication =
    ['planned_workout', 'racing_event'].includes(queueItem.entityType) &&
    queueItem.operation !== 'DELETE'
  if (!isPublication) {
    return await runSyncQueueItem(queueItem)
  }
  try {
    return await withPlannedWorkoutPublishLock(queueItem.entityId, () =>
      runSyncQueueItem(queueItem)
    )
  } catch (error) {
    if (!(error instanceof PublishLockBusyError)) throw error
    // Nothing was tried, so the item goes back with its attempts.
    await prisma.syncQueue.updateMany({
      where: syncQueueClaim(queueItem),
      data: { status: 'PENDING' }
    })
    return false
  }
}

/**
 * Whether this is all that is left of the first publication of a workout. An edit queues its own
 * only while it finds this one waiting, so skipping it could leave the workout unpublished. What is
 * sent is the workout as it is saved now. A waiting update does not count: without an event it sends
 * nothing.
 */
async function isOnlyFirstPublication(queueItem: any, current: PlannedWorkout) {
  if (queueItem.operation !== 'CREATE' || isIntervalsEventId(current.externalId)) return false
  const newer = await prisma.syncQueue.count({
    where: {
      userId: queueItem.userId,
      entityType: 'planned_workout',
      entityId: current.id,
      operation: 'CREATE',
      status: { in: ['PENDING', 'PROCESSING'] },
      structureRevision: current.structureRevision,
      id: { not: queueItem.id }
    }
  })
  return newer === 0
}

/** Shows the athlete that a change could not be sent, after its last attempt. */
async function markPublicationFailed(
  queueItem: any,
  message: string,
  workoutWhere: Prisma.PlannedWorkoutWhereInput = {}
) {
  if (queueItem.operation === 'DELETE') return
  const data = {
    syncStatus: 'FAILED',
    syncError: `Failed after ${MAX_SYNC_ATTEMPTS} attempts: ${message}`
  }
  if (queueItem.entityType === 'planned_workout') {
    // A stale failure must not mark a newer edit FAILED.
    await prisma.plannedWorkout.updateMany({
      where: {
        id: queueItem.entityId,
        ...(typeof queueItem.structureRevision === 'number' && {
          structureRevision: queueItem.structureRevision
        }),
        ...workoutWhere
      },
      data
    })
  } else if (queueItem.entityType === 'racing_event') {
    // A newer edit may have been published meanwhile.
    await prisma.event.updateMany({
      where: { id: queueItem.entityId, syncStatus: 'PENDING' },
      data
    })
  }
}

/** The same for an item whose last attempt ended without a word, such as when the worker stopped. */
export async function failInterruptedPublication(queueItem: any, message: string) {
  if (queueItem.entityType === 'planned_workout' && queueItem.operation === 'CREATE') {
    const current = await prisma.plannedWorkout.findUnique({ where: { id: queueItem.entityId } })
    // An edit since then left its publication to this item
    if (current && (await isOnlyFirstPublication(queueItem, current))) {
      queueItem = { ...queueItem, structureRevision: current.structureRevision }
    }
  }
  // The attempt may have published the workout before it stopped.
  await markPublicationFailed(queueItem, message, { syncStatus: 'PENDING' })
}

async function runSyncQueueItem(queueItem: any): Promise<boolean> {
  const claimWhere = syncQueueClaim(queueItem)
  try {
    const queuedStructureRevision =
      typeof queueItem.structureRevision === 'number' ? queueItem.structureRevision : null
    let currentWorkout: Prisma.PlannedWorkoutGetPayload<{
      include: { publishTargets: typeof PUBLISHED_EVENT_TARGETS }
    }> | null = null
    if (queueItem.entityType === 'planned_workout' && queueItem.operation !== 'DELETE') {
      const current = await prisma.plannedWorkout.findUnique({
        where: { id: queueItem.entityId },
        include: { publishTargets: PUBLISHED_EVENT_TARGETS }
      })
      currentWorkout = current
      // Never publish a deleted workout, or replay an old structured-workout payload after a
      // newer local edit.
      const isOutdated =
        queuedStructureRevision !== null && current?.structureRevision !== queuedStructureRevision
      if (!current || (isOutdated && !(await isOnlyFirstPublication(queueItem, current)))) {
        const superseded = await prisma.syncQueue.updateMany({
          where: claimWhere,
          data: { status: 'SUPERSEDED', completedAt: new Date(), error: null }
        })
        return superseded.count > 0
      }
      // From here on it is about the version that is sent, also when that fails for good.
      if (isOutdated) queueItem = { ...queueItem, structureRevision: current.structureRevision }
      if (current.syncConflict || isHeldBySkip(current)) {
        // Nothing was tried, so the item waits with its attempts until the athlete has decided.
        await prisma.syncQueue.updateMany({ where: claimWhere, data: { status: 'PENDING' } })
        return false
      }
    }
    // Get integration
    const integration = await prisma.integration.findFirst({
      where: {
        userId: queueItem.userId,
        provider: 'intervals'
      }
    })

    if (!integration) {
      // Mark as failed permanently if no integration
      await prisma.syncQueue.updateMany({
        where: claimWhere,
        data: {
          status: 'FAILED',
          error: NO_INTEGRATION_ERROR,
          attempts: queueItem.attempts + 1,
          lastAttempt: new Date()
        }
      })
      return false
    }

    if (currentWorkout && !isPlannedWorkoutSyncOn(integration)) {
      // Nothing was tried, so the item waits with its attempts until the athlete turns it on again.
      await prisma.syncQueue.updateMany({ where: claimWhere, data: { status: 'PENDING' } })
      return false
    }

    // Attempt sync
    let payload = queueItem.payload
    let publishedEvent: any

    if (queueItem.entityType === 'planned_workout') {
      if (currentWorkout) {
        if ((queueItem.structureRevision ?? null) !== queuedStructureRevision) {
          // Once the workout has an event, a retry sees no first publication in this item anymore.
          await prisma.syncQueue.updateMany({
            where: claimWhere,
            data: { structureRevision: queueItem.structureRevision }
          })
        }
        currentWorkout = await withAdoptedEvent(currentWorkout)
        // The workout may have been edited, or published by a later edit, since it was queued.
        payload = {
          ...(await buildIntervalsSyncPayload(queueItem.userId, currentWorkout)),
          // The callers that queue a default duration do so for a workout without one.
          durationSec: currentWorkout.durationSec ?? payload.durationSec
        }
      }
      const operation =
        queueItem.operation === 'CREATE' && isIntervalsEventId(payload.externalId)
          ? 'UPDATE'
          : queueItem.operation
      switch (operation) {
        case 'CREATE': {
          const created = await createIntervalsPlannedWorkout(integration, payload)
          publishedEvent = created
          if (created?.id) {
            payload.externalId = String(created.id)
            await saveCreatedWorkoutEventId(integration, queueItem.entityId, payload.externalId)
          }
          break
        }
        case 'UPDATE':
          if (isIntervalsEventId(payload.externalId)) {
            try {
              publishedEvent = await updateIntervalsPlannedWorkout(
                integration,
                payload.externalId,
                payload
              )
            } catch (error) {
              if (!isIntervalsMissingEventError(error)) {
                throw error
              }

              const recreated = await createIntervalsPlannedWorkout(integration, payload)
              publishedEvent = recreated
              if (recreated?.id) {
                payload.externalId = String(recreated.id)
                await saveCreatedWorkoutEventId(integration, queueItem.entityId, payload.externalId)
              }
            }
          }
          break
        case 'DELETE':
          if (isIntervalsEventId(payload.externalId)) {
            try {
              await deleteIntervalsPlannedWorkout(integration, payload.externalId)
            } catch (error) {
              if (!isIntervalsMissingEventError(error)) throw error
            }
          }
          break
      }
    } else if (queueItem.entityType === 'racing_event') {
      if (queueItem.operation === 'DELETE') {
        if (isIntervalsEventId(payload.externalId)) {
          await deleteIntervalsEvent(integration, payload.externalId)
        }
      } else if (!(await publishRace(integration, queueItem.entityId))) {
        const superseded = await prisma.syncQueue.updateMany({
          where: claimWhere,
          data: { status: 'SUPERSEDED', completedAt: new Date(), error: null }
        })
        return superseded.count > 0
      }
    }

    // Before the item is completed: when this is interrupted, the item is tried again.
    if (currentWorkout) {
      await markPublished(currentWorkout, publishedEvent, new Date())
    }

    // Mark as completed
    const completed = await prisma.syncQueue.updateMany({
      where: claimWhere,
      data: {
        status: 'COMPLETED',
        error: null,
        completedAt: new Date(),
        attempts: queueItem.attempts + 1,
        lastAttempt: new Date()
      }
    })

    if (completed.count === 0) return false

    console.log(`Successfully synced ${queueItem.entityType} ${queueItem.entityId}`)
    return true
  } catch (error: any) {
    console.error(`Failed to process sync queue item ${queueItem.id}:`, error.message)

    // Update failure count
    const newAttempts = queueItem.attempts + 1

    const failed = await prisma.syncQueue.updateMany({
      where: claimWhere,
      data: {
        status: newAttempts >= MAX_SYNC_ATTEMPTS ? 'FAILED' : 'PENDING',
        error: error.message,
        attempts: newAttempts,
        lastAttempt: new Date()
      }
    })

    if (failed.count === 0) return false

    // Update entity with error if permanently failed
    if (newAttempts >= MAX_SYNC_ATTEMPTS) {
      await markPublicationFailed(queueItem, error.message)
    }

    return false
  }
}

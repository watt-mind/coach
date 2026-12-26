import { createHash } from 'node:crypto'
import type { GarminSentWorkout, Integration } from '@prisma/client'
import { serializeCanonicalForGarmin } from './canonical-workout-serializer'
import { prisma } from './db'
import {
  createGarminWorkout,
  createGarminWorkoutSchedule,
  deleteGarminWorkout,
  deleteGarminWorkoutSchedule,
  extractGarminScheduleId,
  GarminRequestError,
  updateGarminWorkout,
  updateGarminWorkoutSchedule
} from './garmin-push'
import {
  loadPlannedWorkoutPublishContext,
  type PlannedWorkoutPublishContext
} from './planned-workout-publish-guards'
import { COMPLETION_FIELDS, isCompletedPlannedWorkout } from './published-event-removal'
import { plannedWorkoutPublishRepository } from './repositories/plannedWorkoutPublishRepository'
import { waitForSharedLock } from './shared-lock'
import { hasActiveStructureGenerationRun } from './structure-generation-run'

export const GARMIN_TRAINING_PROVIDER = 'garmin_training'

const DAY_MS = 24 * 60 * 60 * 1000
/** How long a sent workout is followed after its day, for one that is moved to a later day. */
const FOLLOWED_DAYS = 14
/** After these, a workout is tried once in a while only. */
const QUICK_ATTEMPTS = 5
const SLOW_RETRY_MS = 6 * 60 * 60 * 1000
/** A workout that lost its steps may be about to get new ones. */
const MISSING_STEPS_GRACE_MS = 30 * 60 * 1000

export class GarminPublishBusyError extends Error {
  readonly statusCode = 409
  constructor() {
    super('This workout is already being published to Garmin. Try again in a moment.')
    this.name = 'GarminPublishBusyError'
  }
}

/** Runs one change of a workout at Garmin at a time, across all processes. */
export async function withGarminTrainingLock<T>(
  plannedWorkoutId: string,
  run: () => Promise<T>,
  waitMs = 20_000
): Promise<T> {
  const release = await waitForSharedLock(
    `${GARMIN_TRAINING_PROVIDER}-publish:${plannedWorkoutId}`,
    {
      waitMs,
      busyError: () => new GarminPublishBusyError()
    }
  )
  try {
    return await run()
  } finally {
    await release?.()
  }
}

function buildRequest({ workout, sportSettings }: PlannedWorkoutPublishContext) {
  const payload = serializeCanonicalForGarmin({
    title: workout.title,
    description: workout.description || '',
    type: workout.type,
    structure: workout.structuredWorkout,
    zoneProfileSnapshot: (workout.structuredWorkout as any)?.zoneProfileSnapshot,
    durationSec: workout.durationSec,
    distanceMeters: workout.distanceMeters,
    sourceId: workout.id,
    workout,
    liveSportSettings: sportSettings
  })
  const date = workout.date.toISOString().slice(0, 10)
  const contentHash = createHash('sha256')
    .update(JSON.stringify([date, payload]))
    .digest('hex')
  return { payload, date, contentHash }
}

/** Whether the workout at Garmin is gone or unusable, so that a new one has to replace it. */
function needsNewWorkout(error: any): boolean {
  const message = String(error?.message || '')
  return (
    error?.status === 404 ||
    error?.code === 'GARMIN_OWNER_ID_REQUIRED' ||
    error?.code === 'GARMIN_WORKOUT_ID_INVALID' ||
    message.includes('not a valid `java.lang.Long`') ||
    message.includes("doesn't match with null")
  )
}

/** Sends a workout to the athlete's Garmin calendar, or updates it there. Hold the lock. */
export async function sendWorkoutToGarmin(
  integration: Integration,
  context: PlannedWorkoutPublishContext
) {
  const { workout } = context
  const existing = await plannedWorkoutPublishRepository.getByProvider(
    workout.id,
    GARMIN_TRAINING_PROVIDER
  )
  try {
    const { payload, date, contentHash } = buildRequest(context)

    let workoutId = existing?.externalId || null
    if (workoutId) {
      try {
        await updateGarminWorkout(integration, workoutId, payload)
      } catch (error) {
        if (!needsNewWorkout(error)) throw error
        workoutId = null
      }
    }
    // The day of a workout that is gone went with it.
    let scheduleId = workoutId ? existing?.scheduleId || null : null
    if (!workoutId) {
      const created = await createGarminWorkout(integration, payload)
      workoutId = String(created?.workoutId || created?.id || '')
      if (!workoutId) throw new Error('Garmin workout created but no workoutId was returned')
      // Saved before scheduling, so that a retry does not create the workout again.
      await plannedWorkoutPublishRepository.upsert(workout.id, GARMIN_TRAINING_PROVIDER, {
        externalId: workoutId,
        scheduleId: null,
        status: 'PENDING'
      })
    }

    const schedule = { workoutId: Number(workoutId), date }
    if (scheduleId) {
      try {
        await updateGarminWorkoutSchedule(integration, scheduleId, schedule)
      } catch (error) {
        if (!(error instanceof GarminRequestError) || error.status !== 404) throw error
        scheduleId = null
      }
    }
    if (!scheduleId) {
      scheduleId = extractGarminScheduleId(await createGarminWorkoutSchedule(integration, schedule))
    }

    const sent = {
      userId: workout.userId,
      garminWorkoutId: workoutId,
      garminScheduleId: scheduleId || null,
      date: workout.date,
      contentHash,
      workoutUpdatedAt: workout.updatedAt,
      attempts: 0,
      error: null
    }
    await prisma.garminSentWorkout.upsert({
      where: { plannedWorkoutId: workout.id },
      create: { plannedWorkoutId: workout.id, ...sent },
      update: sent
    })
    const target = {
      externalId: workoutId,
      scheduleId,
      status: 'SYNCED',
      lastSyncedAt: new Date()
    }
    await plannedWorkoutPublishRepository.upsert(workout.id, GARMIN_TRAINING_PROVIDER, {
      ...target,
      error: null
    })
    return { provider: GARMIN_TRAINING_PROVIDER, ...target }
  } catch (error: any) {
    await plannedWorkoutPublishRepository
      .upsert(workout.id, GARMIN_TRAINING_PROVIDER, {
        status: 'FAILED',
        error: error?.message || 'Failed to publish to Garmin'
      })
      .catch((recordError) => console.error('[Garmin] Failure was not recorded:', recordError))
    throw error
  }
}

async function removeFromGarmin(integration: Integration, sent: GarminSentWorkout) {
  if (sent.garminScheduleId) await deleteGarminWorkoutSchedule(integration, sent.garminScheduleId)
  await deleteGarminWorkout(integration, sent.garminWorkoutId)
  await prisma.plannedWorkoutPublishTarget.deleteMany({
    where: { plannedWorkoutId: sent.plannedWorkoutId, provider: GARMIN_TRAINING_PROVIDER }
  })
  await prisma.garminSentWorkout.deleteMany({ where: { id: sent.id } })
}

/** Brings one sent workout at Garmin in line with the planned one. Hold the lock. */
async function followWorkout(
  integration: Integration,
  sentId: string
): Promise<'updated' | 'removed' | 'unchanged'> {
  const sent = await prisma.garminSentWorkout.findUnique({ where: { id: sentId } })
  if (!sent) return 'unchanged'

  const loaded = await loadPlannedWorkoutPublishContext(sent.userId, sent.plannedWorkoutId)
  if (!loaded.ok) {
    if (loaded.code === 'not_found') {
      await removeFromGarmin(integration, sent)
      return 'removed'
    }
    if (loaded.code !== 'no_structure') return 'unchanged'
    const workout = await prisma.plannedWorkout.findUnique({
      where: { id: sent.plannedWorkoutId },
      select: { updatedAt: true }
    })
    const isRecent = !workout || Date.now() - workout.updatedAt.getTime() < MISSING_STEPS_GRACE_MS
    if (isRecent || (await hasActiveStructureGenerationRun(sent.plannedWorkoutId))) {
      return 'unchanged'
    }
    await removeFromGarmin(integration, sent)
    return 'removed'
  }

  let contentHash: string
  try {
    contentHash = buildRequest(loaded.context).contentHash
  } catch (error: any) {
    if (error?.statusCode !== 422) throw error
    // It has become a workout that Garmin cannot take, and the old one would mislead.
    await removeFromGarmin(integration, sent)
    return 'removed'
  }
  if (contentHash !== sent.contentHash) {
    await sendWorkoutToGarmin(integration, loaded.context)
    return 'updated'
  }
  await prisma.garminSentWorkout.update({
    where: { id: sent.id },
    data: { workoutUpdatedAt: loaded.context.workout.updatedAt, attempts: 0, error: null }
  })
  return 'unchanged'
}

/**
 * Updates the workouts that athletes sent to Garmin and that were changed, moved or deleted since.
 * Past and completed workouts stay as they were on the watch.
 */
export async function syncSentGarminWorkouts(now = new Date()) {
  const result = { updated: 0, removed: 0, failed: 0 }
  // It can still be yesterday for the athlete.
  const firstOpenDay = new Date(now.getTime() - DAY_MS / 2)
  firstOpenDay.setUTCHours(0, 0, 0, 0)
  const oldestFollowed = new Date(now.getTime() - FOLLOWED_DAYS * DAY_MS)

  await prisma.garminSentWorkout.deleteMany({ where: { date: { lt: oldestFollowed } } })
  const sentWorkouts = await prisma.garminSentWorkout.findMany({ orderBy: { updatedAt: 'asc' } })
  if (sentWorkouts.length === 0) return result

  const [workouts, integrations] = await Promise.all([
    prisma.plannedWorkout.findMany({
      where: { id: { in: sentWorkouts.map((sent) => sent.plannedWorkoutId) } },
      select: { id: true, date: true, updatedAt: true, ...COMPLETION_FIELDS }
    }),
    prisma.integration.findMany({
      where: { provider: 'garmin', userId: { in: sentWorkouts.map((sent) => sent.userId) } }
    })
  ])
  const workoutById = new Map(workouts.map((workout) => [workout.id, workout]))
  const integrationByUser = new Map(integrations.map((item) => [item.userId, item]))

  for (const sent of sentWorkouts) {
    const integration = integrationByUser.get(sent.userId)
    if (!integration) continue
    const workout = workoutById.get(sent.plannedWorkoutId)
    if ((workout?.date ?? sent.date) < firstOpenDay) continue
    if (workout) {
      if (isCompletedPlannedWorkout(workout)) continue
      if (workout.updatedAt <= sent.workoutUpdatedAt) continue
    }
    const changedSinceFailure = workout && workout.updatedAt > sent.updatedAt
    const isResting =
      sent.attempts >= QUICK_ATTEMPTS && now.getTime() - sent.updatedAt.getTime() < SLOW_RETRY_MS
    if (isResting && !changedSinceFailure) continue

    try {
      const outcome = await withGarminTrainingLock(
        sent.plannedWorkoutId,
        () => followWorkout(integration, sent.id),
        0
      )
      if (outcome !== 'unchanged') result[outcome]++
    } catch (error: any) {
      if (error instanceof GarminPublishBusyError) continue
      result.failed++
      console.error(`[Garmin] Sent workout ${sent.id} was not updated:`, error)
      await prisma.garminSentWorkout.updateMany({
        where: { id: sent.id },
        data: {
          attempts: changedSinceFailure ? 1 : sent.attempts + 1,
          error: String(error?.message || error).slice(0, 1000)
        }
      })
    }
  }
  return result
}

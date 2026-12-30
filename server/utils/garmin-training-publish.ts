import { createHash } from 'node:crypto'
import type { GarminSentWorkout, Integration } from '@prisma/client'
import { serializeCanonicalForGarmin } from './canonical-workout-serializer'
import { getUserLocalDate } from './date'
import { prisma } from './db'
import {
  createGarminWorkout,
  createGarminWorkoutSchedule,
  deleteGarminWorkout,
  deleteGarminWorkoutSchedule,
  extractGarminScheduleId,
  GarminRequestError,
  toGarminWorkoutId,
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

/** Older than any version of a workout, so that the next run looks at it. */
const NEVER = new Date(0)
/** In place of the content hash: the workout was taken out of Garmin because it is skipped. */
const SKIPPED_CONTENT = 'skipped'
const DAY_MS = 24 * 60 * 60 * 1000
/** How long a sent workout is followed after its day, for one that is moved to a later day. */
const FOLLOWED_DAYS = 14
/** After these, a workout is tried once in a while only. */
const QUICK_ATTEMPTS = 5
const SLOW_RETRY_MS = 6 * 60 * 60 * 1000
/** A workout that lost its steps may be about to get new ones. */
const MISSING_STEPS_GRACE_MS = 30 * 60 * 1000
/** Ends a run before the next one starts. */
const RUN_BUDGET_MS = 8 * 60 * 1000
/** Answers about one workout. Any other failure would meet the athlete's next workout too. */
const WORKOUT_ERROR_STATUSES = [400, 404, 409, 422]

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
    error?.status === 410 ||
    error?.code === 'GARMIN_OWNER_ID_REQUIRED' ||
    error?.code === 'GARMIN_WORKOUT_ID_INVALID' ||
    message.includes('not a valid `java.lang.Long`') ||
    message.includes("doesn't match with null")
  )
}

function isOtherGarminAccount(integration: Integration, sent: GarminSentWorkout) {
  return Boolean(
    sent.garminUserId &&
    integration.externalUserId &&
    sent.garminUserId !== integration.externalUserId
  )
}

/**
 * Forgets which version Garmin has. Call it before the first request that changes something there:
 * if a later one fails, an undone edit must not look like the version that was sent before.
 */
async function markOutOfSync(plannedWorkoutId: string) {
  await prisma.garminSentWorkout.updateMany({
    where: { plannedWorkoutId },
    data: { contentHash: '', workoutUpdatedAt: NEVER }
  })
}

/** Takes a workout and its day out of Garmin. Either may be gone already. */
async function deleteAtGarmin(
  integration: Integration,
  workoutId: string,
  scheduleId?: string | null
) {
  if (scheduleId) await deleteGarminWorkoutSchedule(integration, scheduleId)
  await deleteGarminWorkout(integration, workoutId)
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

    const known = await prisma.garminSentWorkout.findUnique({
      where: { plannedWorkoutId: workout.id }
    })
    const isElsewhere = Boolean(known && isOtherGarminAccount(integration, known))

    // Only ids that Garmin can know. Asking it to delete another one would fail forever.
    const stored = existing?.externalId
      ? { workoutId: existing.externalId, scheduleId: existing.scheduleId }
      : { workoutId: known?.garminWorkoutId, scheduleId: known?.garminScheduleId }
    let workoutId = isElsewhere ? null : toGarminWorkoutId(stored.workoutId)?.toString() || null
    let scheduleId = workoutId ? stored.scheduleId || null : null
    if (workoutId) {
      await markOutOfSync(workout.id)
      // Without a schedule id, an earlier request may still have put the workout on a day. A second
      // schedule would show it twice, so the workout is replaced.
      let isUsable = Boolean(scheduleId)
      if (isUsable) {
        try {
          await updateGarminWorkout(integration, workoutId, payload)
        } catch (error) {
          if (!needsNewWorkout(error)) throw error
          isUsable = false
        }
      }
      if (!isUsable) {
        await deleteAtGarmin(integration, workoutId, scheduleId)
        workoutId = null
        scheduleId = null
      }
    }

    const record = (state: {
      garminWorkoutId: string
      garminScheduleId: string | null
      contentHash: string
      workoutUpdatedAt: Date
    }) => {
      const sent = {
        ...state,
        userId: workout.userId,
        garminUserId: integration.externalUserId,
        date: workout.date,
        attempts: 0,
        error: null,
        // Thresholds that change while Garmin answers are newer than what was sent
        updatedAt: context.readAt
      }
      return prisma.garminSentWorkout.upsert({
        where: { plannedWorkoutId: workout.id },
        create: { plannedWorkoutId: workout.id, ...sent },
        update: sent
      })
    }

    if (!workoutId) {
      const created = await createGarminWorkout(integration, payload)
      workoutId = String(created?.workoutId || created?.id || '')
      if (!workoutId) throw new Error('Garmin workout created but no workoutId was returned')
      // Saved before scheduling, so that a retry or a delete finds the workout.
      await record({
        garminWorkoutId: workoutId,
        garminScheduleId: null,
        contentHash: '',
        workoutUpdatedAt: NEVER
      })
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
        if (!(error instanceof GarminRequestError) || ![404, 410].includes(error.status)) {
          throw error
        }
        scheduleId = null
        // Saved before the new schedule, so that a retry does not add a second one.
        await plannedWorkoutPublishRepository.upsert(workout.id, GARMIN_TRAINING_PROVIDER, {
          scheduleId: null
        })
        await prisma.garminSentWorkout.updateMany({
          where: { plannedWorkoutId: workout.id },
          data: { garminScheduleId: null }
        })
      }
    }
    if (!scheduleId) {
      scheduleId = extractGarminScheduleId(await createGarminWorkoutSchedule(integration, schedule))
    }

    await record({
      garminWorkoutId: workoutId,
      garminScheduleId: scheduleId || null,
      contentHash,
      workoutUpdatedAt: workout.updatedAt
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
  await takeOutOfGarmin(integration, sent)
  await prisma.garminSentWorkout.deleteMany({ where: { id: sent.id } })
}

/** The record of what was sent stays, so that the workout can come back. */
async function takeOutOfGarmin(integration: Integration, sent: GarminSentWorkout) {
  await markOutOfSync(sent.plannedWorkoutId)
  await deleteAtGarmin(integration, sent.garminWorkoutId, sent.garminScheduleId)
  await prisma.plannedWorkoutPublishTarget.deleteMany({
    where: { plannedWorkoutId: sent.plannedWorkoutId, provider: GARMIN_TRAINING_PROVIDER }
  })
}

/** Brings one sent workout at Garmin in line with the planned one. Hold the lock. */
async function followWorkout(
  integration: Integration,
  sentId: string,
  today: Date
): Promise<'updated' | 'removed' | 'unchanged'> {
  const sent = await prisma.garminSentWorkout.findUnique({ where: { id: sentId } })
  if (!sent) return 'unchanged'
  const current = await prisma.plannedWorkout.findUnique({
    where: { id: sent.plannedWorkoutId },
    select: { updatedAt: true, date: true, ...COMPLETION_FIELDS }
  })
  if (current && isCompletedPlannedWorkout(current)) return 'unchanged'

  if (current?.completionStatus === 'SKIPPED') {
    const isGone = sent.contentHash === SKIPPED_CONTENT
    if (!isGone) await takeOutOfGarmin(integration, sent)
    await prisma.garminSentWorkout.update({
      where: { id: sent.id },
      data: {
        garminScheduleId: null,
        contentHash: SKIPPED_CONTENT,
        workoutUpdatedAt: current.updatedAt,
        date: current.date,
        attempts: 0,
        error: null
      }
    })
    return isGone ? 'unchanged' : 'removed'
  }

  const loaded = await loadPlannedWorkoutPublishContext(sent.userId, sent.plannedWorkoutId)
  if (!loaded.ok) {
    if (loaded.code === 'not_found') {
      await removeFromGarmin(integration, sent)
      return 'removed'
    }
    if (loaded.code !== 'no_structure') return 'unchanged'
    const isRecent = !current || Date.now() - current.updatedAt.getTime() < MISSING_STEPS_GRACE_MS
    if (isRecent || (await hasActiveStructureGenerationRun(sent.plannedWorkoutId))) {
      return 'unchanged'
    }
    await removeFromGarmin(integration, sent)
    return 'removed'
  }

  if (loaded.context.workout.date < today) {
    // Moved to a day that is over, so the watch must not offer it on the old one.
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
    data: {
      workoutUpdatedAt: loaded.context.workout.updatedAt,
      attempts: 0,
      error: null,
      updatedAt: loaded.context.readAt
    }
  })
  return 'unchanged'
}

/**
 * Starts following workouts that were sent before Garmin was kept up to date, also by an older
 * version that still runs during a release.
 */
async function adoptSentWorkouts(firstOpenDay: Date) {
  const targets = await prisma.plannedWorkoutPublishTarget.findMany({
    where: {
      provider: GARMIN_TRAINING_PROVIDER,
      externalId: { not: null },
      plannedWorkout: { date: { gte: firstOpenDay } }
    },
    select: {
      externalId: true,
      scheduleId: true,
      plannedWorkoutId: true,
      plannedWorkout: { select: { userId: true, date: true } }
    }
  })
  const rows = targets
    .filter((target) => toGarminWorkoutId(target.externalId) != null)
    .map((target) => ({
      userId: target.plannedWorkout.userId,
      plannedWorkoutId: target.plannedWorkoutId,
      garminWorkoutId: target.externalId!,
      garminScheduleId: target.scheduleId || null,
      date: target.plannedWorkout.date,
      contentHash: '',
      workoutUpdatedAt: NEVER
    }))
  if (rows.length > 0) {
    await prisma.garminSentWorkout.createMany({ data: rows, skipDuplicates: true })
  }
}

/**
 * When the thresholds of an athlete can have changed for the last time. Garmin has relative targets
 * in watts and beats, so they follow new thresholds. A look at a workout sends it only when its
 * content is different now.
 */
function settingsChangedAt(user: { updatedAt: Date; sportSettings: { updatedAt: Date }[] }) {
  return new Date(Math.max(...[user, ...user.sportSettings].map((row) => row.updatedAt.getTime())))
}

/**
 * Updates the workouts that athletes sent to Garmin and that were changed, moved, skipped or
 * deleted since, or whose thresholds were changed. A skipped one comes back when the skip is undone.
 * Past and completed workouts stay as they were on the watch.
 */
export async function syncSentGarminWorkouts(now = new Date()) {
  const result = { updated: 0, removed: 0, failed: 0 }
  // It can still be yesterday for some athletes.
  const firstOpenDay = new Date(now.getTime() - DAY_MS / 2)
  firstOpenDay.setUTCHours(0, 0, 0, 0)
  const oldestFollowed = new Date(now.getTime() - FOLLOWED_DAYS * DAY_MS)

  const startedAt = Date.now()

  await prisma.garminSentWorkout.deleteMany({ where: { date: { lt: oldestFollowed } } })
  await adoptSentWorkouts(firstOpenDay)
  const sentWorkouts = await prisma.garminSentWorkout.findMany({ orderBy: { updatedAt: 'asc' } })
  if (sentWorkouts.length === 0) return result

  const [workouts, integrations] = await Promise.all([
    prisma.plannedWorkout.findMany({
      where: { id: { in: sentWorkouts.map((sent) => sent.plannedWorkoutId) } },
      select: { id: true, date: true, updatedAt: true, ...COMPLETION_FIELDS }
    }),
    prisma.integration.findMany({
      where: { provider: 'garmin', userId: { in: sentWorkouts.map((sent) => sent.userId) } },
      include: {
        user: {
          select: {
            timezone: true,
            updatedAt: true,
            sportSettings: { select: { updatedAt: true } }
          }
        }
      }
    })
  ])
  const workoutById = new Map(workouts.map((workout) => [workout.id, workout]))
  const integrationByUser = new Map(integrations.map((item) => [item.userId, item]))

  const failingAthletes = new Set<string>()
  let limitedAthletes = 0

  for (const sent of sentWorkouts) {
    if (Date.now() - startedAt > RUN_BUDGET_MS) break
    const integration = integrationByUser.get(sent.userId)
    if (!integration || failingAthletes.has(sent.userId)) continue
    if (isOtherGarminAccount(integration, sent)) continue
    const { timezone } = integration.user
    const today = timezone ? getUserLocalDate(timezone, now) : firstOpenDay
    const workout = workoutById.get(sent.plannedWorkoutId)
    if (sent.date < today && (!workout || workout.date < today)) continue
    if (workout) {
      if (isCompletedPlannedWorkout(workout)) continue
      const isSameDay =
        workout.date.toISOString().slice(0, 10) === sent.date.toISOString().slice(0, 10)
      const isSeen =
        workout.updatedAt <= sent.workoutUpdatedAt &&
        settingsChangedAt(integration.user) <= sent.updatedAt
      // Also one that was sent after it was skipped, as older versions allowed
      const isStillThere =
        workout.completionStatus === 'SKIPPED' && sent.contentHash !== SKIPPED_CONTENT
      if (isSameDay && isSeen && !isStillThere) continue
    }
    const changedSinceFailure = workout && workout.updatedAt > sent.updatedAt
    const isResting =
      sent.attempts >= QUICK_ATTEMPTS && now.getTime() - sent.updatedAt.getTime() < SLOW_RETRY_MS
    if (isResting && !changedSinceFailure) continue

    try {
      const outcome = await withGarminTrainingLock(
        sent.plannedWorkoutId,
        () => followWorkout(integration, sent.id, today),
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
          // This write also hides new thresholds, which still have to arrive.
          workoutUpdatedAt: NEVER,
          error: String(error?.message || error).slice(0, 1000)
        }
      })
      // One athlete can have a limit of their own. A second one means that Garmin limits the app.
      if (error?.status === 429 && ++limitedAthletes > 1) break
      if (!WORKOUT_ERROR_STATUSES.includes(error?.status)) failingAthletes.add(sent.userId)
    }
  }
  return result
}

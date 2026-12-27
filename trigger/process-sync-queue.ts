import './init'
import type { Prisma } from '@prisma/client'
import { logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import { isHeldBySkip } from '../server/utils/published-event'
import { dispatchTask } from '../server/utils/task-dispatcher'

// Twice the 300-second task duration, allowing conservative recovery after interruption.
export const SYNC_CLAIM_LEASE_MS = 10 * 60 * 1000

const BATCH_SIZE = 50
/** Ends a run before the task is stopped, with time left for the item in progress. */
const RUN_BUDGET_MS = 4 * 60 * 1000
/** After so many, the other changes of an athlete wait for a later run. */
const MAX_FAILURES_PER_ATHLETE = 3
/** How long a change waits after its first and its second failed attempt. */
const RETRY_DELAYS_MS = [30 * 60 * 1000, 6 * 60 * 60 * 1000]

/** Changes that nothing touched for longer are too old to be sent without the athlete asking. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const CLAIM_EXPIRED_ERROR = 'Sync claim expired after maximum attempts'

type SyncQueuePayload = {
  after?: { createdAt: string; id: string }
  /** Athletes whose changes keep failing in this series of runs. */
  skipUserIds?: string[]
  /**
   * Only the changes of this athlete, who waits for a sync. They do not wait for their next attempt
   * and can have any age. The other athletes' are left to the schedule.
   */
  retryUserId?: string
}

/**
 * The changes that were queued, tried or queued again lately; each of these writes `updatedAt`. For
 * an athlete who asked for a sync, all of theirs and no others.
 */
function recentWhere(retryUserId?: string): Prisma.SyncQueueWhereInput {
  return retryUserId
    ? { userId: retryUserId }
    : { updatedAt: { gte: new Date(Date.now() - MAX_AGE_MS) } }
}

/** The waiting changes whose next attempt is due. */
function duePendingWhere(retryUserId?: string): Prisma.SyncQueueWhereInput {
  return {
    status: 'PENDING',
    attempts: { lt: 3 },
    OR: [
      { attempts: { lt: 1 } },
      { lastAttempt: null },
      ...RETRY_DELAYS_MS.map((delay, index) => ({
        attempts: index + 1,
        lastAttempt: { lt: new Date(Date.now() - delay) }
      })),
      ...(retryUserId ? [{ userId: retryUserId }] : [])
    ]
  }
}

/**
 * Workouts whose publication waits until the athlete has resolved a conflict, has planned a skipped
 * workout again, or has turned the sync of planned workouts on again. Left in the query, they would
 * take the places of the items that can be processed.
 */
async function findHeldWorkoutIds(isRecent: Prisma.SyncQueueWhereInput): Promise<string[]> {
  const waiting = await prisma.syncQueue.findMany({
    where: {
      status: { in: ['PENDING', 'PROCESSING'] },
      entityType: 'planned_workout',
      operation: { not: 'DELETE' },
      AND: [isRecent]
    },
    select: { entityId: true },
    distinct: ['entityId']
  })
  if (waiting.length === 0) return []
  const held = await prisma.plannedWorkout.findMany({
    where: {
      id: { in: waiting.map((item) => item.entityId) },
      OR: [
        { syncConflict: true },
        {
          user: {
            integrations: {
              some: {
                provider: 'intervals',
                settings: { path: ['importPlannedWorkouts'], equals: false }
              }
            }
          }
        }
      ]
    },
    select: { id: true }
  })
  const skipped = await prisma.plannedWorkout.findMany({
    where: { id: { in: waiting.map((item) => item.entityId) }, completionStatus: 'SKIPPED' },
    select: { id: true, completionStatus: true, externalId: true }
  })
  return [...held, ...skipped.filter(isHeldBySkip)].map((workout) => workout.id)
}

/**
 * Process Sync Queue - Retry failed Intervals.icu syncs
 *
 * This task processes pending sync operations.
 * It retries failed syncs to Intervals.icu for planned workouts and availability.
 * Changes start it, and so does the schedule in server/utils/task-manifest.json.
 *
 * Max attempts: 3 per operation, spaced out by RETRY_DELAYS_MS
 * After 3 failures, the item is marked as FAILED and removed from retry queue.
 */
export const processSyncQueueTask = task({
  id: 'process-sync-queue',
  maxDuration: 300, // 5 minutes max
  run: async (payload?: SyncQueuePayload) => {
    logger.log('Starting sync queue processing')

    try {
      // Fetch all pending sync operations
      // SyncQueue is a system utility table, not a core domain model like Workout/Nutrition.
      // Direct prisma access here is acceptable as it's not subject to business logic like duplicates.
      const startedAt = Date.now()
      const isRecent = recentWhere(payload?.retryUserId)
      const heldIds = await findHeldWorkoutIds(isRecent)
      const skippedUserIds = new Set(payload?.skipUserIds)
      const after = payload?.after
      const pendingItems = await prisma.syncQueue.findMany({
        where: {
          NOT: {
            entityType: 'planned_workout',
            operation: { not: 'DELETE' },
            entityId: { in: heldIds }
          },
          ...(skippedUserIds.size > 0 && { userId: { notIn: [...skippedUserIds] } }),
          AND: [
            isRecent,
            ...(after
              ? [
                  {
                    OR: [
                      { createdAt: { gt: new Date(after.createdAt) } },
                      { createdAt: new Date(after.createdAt), id: { gt: after.id } }
                    ]
                  }
                ]
              : [])
          ],
          OR: [
            duePendingWhere(payload?.retryUserId),
            {
              status: 'PROCESSING',
              OR: [
                { lastAttempt: null },
                { lastAttempt: { lt: new Date(Date.now() - SYNC_CLAIM_LEASE_MS) } }
              ]
            }
          ]
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], // Oldest first
        take: BATCH_SIZE
      })

      logger.log(`Found ${pendingItems.length} pending sync operations`)

      if (pendingItems.length === 0) {
        return {
          success: true,
          processed: 0,
          succeeded: 0,
          failed: 0,
          message: 'No pending items to process'
        }
      }

      let succeeded = 0
      let failed = 0
      const failuresByUser = new Map<string, number>()
      let last: (typeof pendingItems)[number] | undefined

      // Process each item
      for (const item of pendingItems) {
        if (Date.now() - startedAt > RUN_BUDGET_MS) break
        last = item
        if (skippedUserIds.has(item.userId)) continue
        const abandoned = item.status === 'PROCESSING'
        const attempts = item.attempts + (abandoned ? 1 : 0)
        const claimTimestamp = new Date()
        // Include the observed timestamp and budget: only one recovery contender can win.
        const claimed = await prisma.syncQueue.updateMany({
          where: {
            id: item.id,
            status: abandoned ? 'PROCESSING' : 'PENDING',
            lastAttempt: item.lastAttempt,
            attempts: item.attempts
          },
          data:
            attempts >= 3
              ? { status: 'FAILED', attempts, error: CLAIM_EXPIRED_ERROR }
              : { status: 'PROCESSING', attempts, lastAttempt: claimTimestamp }
        })

        if (claimed.count === 0) {
          logger.log(`Skipping sync item ${item.id} - already claimed by another worker`)
          continue
        }

        const { failInterruptedPublication, processSyncQueueItem } =
          await import('../server/utils/intervals-sync')
        if (attempts >= 3) {
          failed++
          await failInterruptedPublication(item, CLAIM_EXPIRED_ERROR)
          continue
        }

        try {
          // The helper owns completion/retry writes, including SUPERSEDED and permanent failures.
          const success = await processSyncQueueItem({
            ...item,
            status: 'PROCESSING',
            attempts,
            lastAttempt: claimTimestamp
          })
          if (success) {
            succeeded++
          } else {
            failed++
            const failures = (failuresByUser.get(item.userId) ?? 0) + 1
            failuresByUser.set(item.userId, failures)
            if (failures >= MAX_FAILURES_PER_ATHLETE) skippedUserIds.add(item.userId)
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const isLastAttempt = attempts + 1 >= 3
          const recorded = await prisma.syncQueue.updateMany({
            where: { id: item.id, status: 'PROCESSING', lastAttempt: claimTimestamp, attempts },
            data: {
              attempts: attempts + 1,
              status: isLastAttempt ? 'FAILED' : 'PENDING',
              error: message
            }
          })
          if (isLastAttempt && recorded.count > 0) {
            await failInterruptedPublication(item, message)
          }
          failed++
        }
      }

      // A long plan queues more than one batch. The next run starts behind this one, also when
      // nothing got through: the changes behind it can be those of other athletes.
      const isLastItem = last === pendingItems.at(-1)
      if (last && (pendingItems.length === BATCH_SIZE || !isLastItem)) {
        await dispatchTask('process-sync-queue', {
          after: { createdAt: last.createdAt.toISOString(), id: last.id },
          ...(skippedUserIds.size > 0 && { skipUserIds: [...skippedUserIds] }),
          ...(payload?.retryUserId && { retryUserId: payload.retryUserId })
        }).catch((error) => logger.warn('Failed to start the next batch', { error }))
      }

      logger.log('Sync queue processing complete', {
        total: pendingItems.length,
        succeeded,
        failed
      })

      return {
        success: true,
        processed: pendingItems.length,
        succeeded,
        failed
      }
    } catch (error) {
      logger.error('Error processing sync queue', { error })
      throw error
    }
  }
})

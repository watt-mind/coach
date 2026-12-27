import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { withoutPendingHistory, withPendingHistory } from '../server/utils/sync-range'
import { changeIntegrationSettings } from '../server/utils/integration-settings-write'
import { userIngestionQueue } from './queues'
import { prisma } from '../server/utils/db'
import { IntervalsService } from '../server/utils/services/intervalsService'
import { metabolicService } from '../server/utils/services/metabolicService'
import { getUserTimezone, getEndOfDayUTC, getUserLocalDate } from '../server/utils/date'
import { shouldIngestWellness } from '../server/utils/integration-settings'
import { isNutritionTrackingEnabled } from '../server/utils/nutrition/feature'
import {
  refreshFuelingAfterImport,
  refreshStoredFuelingPlans
} from '../server/utils/nutrition/refresh-stored-fueling'
import type { IngestionResult } from './types'
import { yieldTaskHeartbeat } from '../server/utils/task-runtime'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { dispatchTaskAndWait } from '../server/utils/task-dispatcher'
import { getCurrentTaskExecution, registerTaskHandler } from '../server/utils/task-registry'

/** What the day targets depend on, per planned workout. Never throws. */
async function snapshotPlannedWorkouts(userId: string, start: Date, end: Date) {
  try {
    const rows = await prisma.plannedWorkout.findMany({
      where: { userId, date: { gte: start, lte: end } },
      select: {
        id: true,
        date: true,
        startTime: true,
        type: true,
        durationSec: true,
        tss: true,
        workIntensity: true,
        completed: true,
        completionStatus: true
      }
    })
    return new Map(rows.map((row) => [row.id, { date: row.date, key: JSON.stringify(row) }]))
  } catch (err) {
    logger.error('Failed to read planned workouts for the fueling update', { err })
    return new Map<string, { date: Date; key: string }>()
  }
}

type IngestIntervalsPayload = {
  userId: string
  startDate: string
  endDate: string
  manualSync?: boolean
  partOfSyncAll?: boolean
}

export async function runIngestIntervals(
  payload: IngestIntervalsPayload
): Promise<IngestionResult> {
  const { userId, startDate, endDate, manualSync = false } = payload

  logger.log('Starting Intervals.icu ingestion', { userId, startDate, endDate })

  // Fetch integration
  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'intervals'
      }
    }
  })

  if (!integration) {
    logger.log('Intervals.icu integration not found for user; skipping ingestion', {
      userId,
      startDate,
      endDate
    })
    return integrationDisconnectedResult('Intervals.icu', payload)
  }

  // As in a sync of all providers, which does it itself: the changes of the athlete go out before
  // the import reads the calendar. A repeated run must not use up their attempts.
  if (
    manualSync &&
    !payload.partOfSyncAll &&
    (getCurrentTaskExecution()?.attemptNumber ?? 1) === 1
  ) {
    try {
      const queueRun = await dispatchTaskAndWait('process-sync-queue', { retryUserId: userId })
      if (!queueRun.ok) throw queueRun.error
    } catch (error) {
      logger.warn('Failed to send the waiting changes to Intervals.icu', { error })
    }
  }

  // Update sync status. The row can be deleted between the fetch above and this
  // write if the user disconnects mid-flight — that is a clean skip, not a failure.
  // A long range is noted first, so that a retry after a failure asks for it again.
  await changeIntegrationSettings(userId, 'intervals', (settings) =>
    withPendingHistory(settings, new Date(startDate))
  )
  if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
    return integrationDisconnectedResult('Intervals.icu', payload)
  }

  let result: IngestionResult

  try {
    const timezone = await getUserTimezone(userId)
    const start = new Date(startDate)
    const end = new Date(endDate)

    // Calculate 'now' to cap historical data fetching
    const now = new Date()
    // Cap at end of today in user's timezone to allow for timezone differences but prevent far future
    const historicalEndLocal = getEndOfDayUTC(timezone, now)

    const historicalEnd = end > historicalEndLocal ? historicalEndLocal : end

    const settings = (integration.settings as Record<string, any> | null) || {}
    const shouldAutoSyncSportSettings =
      manualSync && settings.autoSyncSportSettingsOnManualSync === true

    if (shouldAutoSyncSportSettings) {
      logger.log('Auto-syncing Intervals sport settings during manual sync', { userId })
      try {
        await IntervalsService.syncProfile(userId)
      } catch (error) {
        logger.warn(
          'Failed to auto-sync Intervals sport settings during manual sync; continuing ingestion',
          {
            userId,
            error: error instanceof Error ? error.message : String(error)
          }
        )
      }
    }

    await yieldTaskHeartbeat()

    // Fetch planned workouts (import all categories)
    logger.log('Syncing planned workouts...')
    // Today is refreshed below; later days only where their planned workouts changed.
    const todayTime = getUserLocalDate(timezone).getTime()
    const futureStart = new Date(Math.max(start.getTime(), todayTime))
    const before = await snapshotPlannedWorkouts(userId, futureStart, end)
    let planSync
    try {
      planSync = await IntervalsService.syncPlannedWorkouts(userId, start, end)
    } finally {
      // Not at the end of the run: if a later step fails, the next attempt finds the plan as it is
      // now and sees no change.
      const after = await snapshotPlannedWorkouts(userId, futureStart, end)
      const changedDates = [
        ...[...before].filter(([id, row]) => after.get(id)?.key !== row.key),
        ...[...after].filter(([id, row]) => before.get(id)?.key !== row.key)
      ].map(([, row]) => row.date)
      await refreshStoredFuelingPlans(
        userId,
        changedDates.filter((date) => date.getTime() !== todayTime),
        'IngestIntervals'
      )
    }
    const {
      plannedWorkouts: plannedWorkoutsUpserted,
      events: eventsUpserted,
      notes: notesUpserted
    } = planSync
    logger.log(
      `Upserted ${plannedWorkoutsUpserted} planned workouts, ${eventsUpserted} racing events, and ${notesUpserted} calendar notes`
    )

    await yieldTaskHeartbeat()

    // Fetch activities
    logger.log('Syncing activities...')
    const workoutsUpserted = await refreshFuelingAfterImport(userId, 'IngestIntervals', () =>
      IntervalsService.syncActivities(userId, start, historicalEnd)
    )
    logger.log(`Upserted ${workoutsUpserted} workouts`)

    await yieldTaskHeartbeat()

    let wellnessUpserted = 0
    if (shouldIngestWellness(settings)) {
      logger.log('Syncing wellness data...')
      wellnessUpserted = await IntervalsService.syncWellness(userId, start, historicalEnd)
      logger.log(`Upserted ${wellnessUpserted} wellness entries`)
    } else {
      logger.log('Wellness ingestion disabled for Intervals.icu, skipping')
    }

    // REACTIVE: Trigger fueling plan update for today
    // This ensures that newly synced workouts/events are immediately reflected.
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        const today = timezone ? getUserLocalDate(timezone) : new Date()
        await metabolicService.calculateFuelingPlanForDate(userId, today, { persist: true })
      }
    } catch (err) {
      logger.error('Failed to trigger fueling plan update', { err })
    }

    result = {
      success: true,
      counts: {
        workouts: workoutsUpserted,
        wellness: wellnessUpserted,
        plannedWorkouts: plannedWorkoutsUpserted,
        events: eventsUpserted
      },
      userId,
      startDate,
      endDate
    }
  } catch (error) {
    logger.error('Error ingesting Intervals data', { error })

    const recorded = await writeSyncStatus(
      integration.id,
      {
        syncStatus: 'FAILED',
        errorMessage: error instanceof Error ? error.message : 'Unknown error'
      },
      { ingestionFailed: true }
    )
    // Disconnected during the run: whatever failed, there is nothing left to retry.
    if (!recorded) return integrationDisconnectedResult('Intervals.icu', payload)

    throw error
  }

  await changeIntegrationSettings(userId, 'intervals', (settings) =>
    withoutPendingHistory(settings, new Date(startDate))
  )

  await writeSyncStatus(integration.id, {
    syncStatus: 'SUCCESS',
    lastSyncAt: new Date(),
    errorMessage: null,
    initialSyncCompleted: true
  })

  return result
}

registerTaskHandler('ingest-intervals', runIngestIntervals)

export const ingestIntervalsTask = task({
  id: 'ingest-intervals',
  maxDuration: 14400, // 4 hours
  queue: userIngestionQueue,
  run: runIngestIntervals
})

import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import {
  fetchOuraDailySleep,
  fetchOuraSleepPeriods,
  fetchOuraDailyActivity,
  fetchOuraDailyReadiness,
  fetchOuraWorkouts,
  fetchOuraDailySpO2,
  fetchOuraDailyStress,
  fetchOuraVO2Max,
  hasOuraScope,
  normalizeOuraWellness,
  normalizeOuraWorkout
} from '../server/utils/oura'
import { prisma } from '../server/utils/db'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestActivities, shouldIngestWellness } from '../server/utils/integration-settings'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { parseCalendarDate } from '../server/utils/date'
import { normalizeTSS } from '../server/utils/normalize-tss'
import { calculateWorkoutStress } from '../server/utils/calculate-workout-stress'
import { buildAuthFailureResult } from '../server/utils/ingestion-failure'
import { IntegrationAuthError } from '../server/utils/integration-errors'
import { withSyncFollowUps } from '../server/utils/sync-follow-ups'
import type { IngestionResult } from './types'
import { registerTaskHandler } from '../server/utils/task-registry'

type IngestOuraPayload = {
  userId: string
  startDate: string
  endDate: string
}

export async function runIngestOura(payload: IngestOuraPayload): Promise<IngestionResult> {
  const { userId, startDate, endDate } = payload

  logger.log('[Oura Ingest] Starting ingestion', {
    userId,
    startDate,
    endDate
  })

  // Fetch integration
  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'oura'
      }
    }
  })

  if (!integration) {
    logger.log('Oura integration not found for user; skipping ingestion', { userId })
    return integrationDisconnectedResult('Oura', { userId, startDate, endDate })
  }

  if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
    return integrationDisconnectedResult('Oura', { userId, startDate, endDate })
  }

  try {
    const start = new Date(startDate)
    const end = new Date(endDate)
    const settings = (integration.settings as Record<string, any> | null) || {}
    const wellnessEnabled = shouldIngestWellness(settings)

    const denied = new Set<string>()

    const [sleepData, sleepPeriodsData, activityData, readinessData] = wellnessEnabled
      ? await Promise.all([
          fetchOuraDailySleep(integration, start, end, denied),
          fetchOuraSleepPeriods(integration, start, end, denied),
          fetchOuraDailyActivity(integration, start, end, denied),
          fetchOuraDailyReadiness(integration, start, end, denied)
        ])
      : [[], [], [], []]

    // The optional collections of a single-day sync. A denial of these says nothing about the token.
    const canFetchSpO2 = !integration.scope || hasOuraScope(integration, 'spo2Daily')
    const [spo2Data, stressData, vo2maxData] = wellnessEnabled
      ? await Promise.all([
          canFetchSpO2 ? fetchOuraDailySpO2(integration, start, end) : Promise.resolve([]),
          fetchOuraDailyStress(integration, start, end),
          fetchOuraVO2Max(integration, start, end)
        ])
      : [[], [], []]

    if (wellnessEnabled) {
      logger.log(
        `[Oura Ingest] Fetched records: DailySleep=${sleepData.length}, SleepPeriods=${sleepPeriodsData.length}, Activity=${activityData.length}, Readiness=${readinessData.length}`
      )
    } else {
      logger.log('[Oura Ingest] Wellness Disabled - Skipping')
    }

    // Group by date to normalize
    // Oura dates are YYYY-MM-DD. We'll map them.
    const dates = new Set<string>()
    const sleepMap = new Map<string, any>()
    const sleepPeriodsMap = new Map<string, any[]>()
    const activityMap = new Map<string, any>()
    const readinessMap = new Map<string, any>()

    sleepData.forEach((d: any) => {
      dates.add(d.day)
      sleepMap.set(d.day, d)
    })
    sleepPeriodsData.forEach((d: any) => {
      dates.add(d.day)
      const list = sleepPeriodsMap.get(d.day) || []
      list.push(d)
      sleepPeriodsMap.set(d.day, list)
    })
    activityData.forEach((d: any) => {
      dates.add(d.day)
      activityMap.set(d.day, d)
    })
    readinessData.forEach((d: any) => {
      dates.add(d.day)
      readinessMap.set(d.day, d)
    })

    const byDay = (records: any[]) => {
      const map = new Map<string, any>()
      for (const record of records) {
        dates.add(record.day)
        map.set(record.day, record)
      }
      return map
    }
    const spo2Map = byDay(spo2Data)
    const stressMap = byDay(stressData)
    const vo2maxMap = byDay(vo2maxData)

    let wellnessUpsertCount = 0
    let wellnessSkippedCount = 0

    if (wellnessEnabled) {
      for (const dateStr of dates) {
        const sleep = sleepMap.get(dateStr)
        const sleepPeriods = sleepPeriodsMap.get(dateStr) || []
        const activity = activityMap.get(dateStr)
        const readiness = readinessMap.get(dateStr)

        const utcDate = parseCalendarDate(dateStr)
        if (!utcDate) {
          wellnessSkippedCount++
          continue
        }

        const wellness = normalizeOuraWellness(
          sleep,
          activity,
          readiness,
          sleepPeriods,
          userId,
          utcDate,
          {
            spo2: spo2Map.get(dateStr),
            stress: stressMap.get(dateStr),
            vo2max: vo2maxMap.get(dateStr)
          }
        )

        if (!wellness) {
          wellnessSkippedCount++
          continue
        }

        await wellnessRepository.upsert(
          userId,
          wellness.date,
          wellness as any,
          wellness as any,
          'oura'
        )
        wellnessUpsertCount++
      }
    }

    logger.log(
      `[Oura Ingest] Wellness Complete - Saved: ${wellnessUpsertCount}, Skipped: ${wellnessSkippedCount}`
    )

    // 2. Fetch Workouts
    const OURA_WORKOUTS_ENABLED = shouldIngestActivities(
      'oura',
      integration.ingestWorkouts,
      settings
    )

    let workoutUpsertCount = 0

    if (OURA_WORKOUTS_ENABLED) {
      // Re-fetch integration so subsequent requests use any token rotated during wellness fetch.
      const latestIntegration =
        (await prisma.integration.findUnique({ where: { id: integration.id } })) || integration
      const workouts = await fetchOuraWorkouts(latestIntegration, start, end, denied)
      logger.log(`[Oura Ingest] Fetched ${workouts.length} workout records`)

      for (const workout of workouts) {
        const normalized = normalizeOuraWorkout(workout, userId)

        if (!normalized) continue

        const upserted = await workoutRepository.upsert(
          userId,
          'oura',
          normalized.externalId,
          normalized as any,
          normalized as any
        )
        workoutUpsertCount++

        // TSS Normalization
        try {
          const tssResult = await normalizeTSS(upserted.record.id, userId)
          if (tssResult.tss !== null) {
            await calculateWorkoutStress(upserted.record.id, userId)
          }
        } catch (error) {
          logger.error('[Oura Ingest] Failed to normalize TSS', {
            workoutId: upserted.record.id,
            error
          })
        }
      }
      logger.log(`[Oura Ingest] Workouts Complete - Upserted: ${workoutUpsertCount}`)
    } else {
      logger.log('[Oura Ingest] Workouts Disabled - Skipping')
    }

    const requested = (wellnessEnabled ? 4 : 0) + (OURA_WORKOUTS_ENABLED ? 1 : 0)
    if (denied.size > 0 && denied.size === requested) {
      throw new IntegrationAuthError({
        provider: 'oura',
        integrationId: integration.id,
        statusCode: 403,
        message:
          'Oura does not allow access to your data. Check that your Oura membership is active, then reconnect Oura.'
      })
    }

    await writeSyncStatus(integration.id, {
      syncStatus: 'SUCCESS',
      lastSyncAt: new Date(),
      errorMessage: null
    })

    return {
      success: true,
      counts: {
        wellness: wellnessUpsertCount,
        workouts: workoutUpsertCount
      },
      skipped: wellnessSkippedCount,
      userId,
      startDate,
      endDate
    }
  } catch (error) {
    const authFailure = buildAuthFailureResult(error, { userId, startDate, endDate })
    if (authFailure) {
      logger.warn('[Oura Ingest] Authorization expired or revoked', {
        integrationId: integration.id,
        message: authFailure.message,
        code: authFailure.error?.code,
        statusCode: authFailure.error?.statusCode
      })
      // The error can come from a data request, which writes no status itself.
      await writeSyncStatus(
        integration.id,
        { syncStatus: 'FAILED', errorMessage: authFailure.message },
        { ingestionFailed: true }
      )
      return authFailure
    }

    logger.error('[Oura Ingest] Error ingesting data', { error })
    const recorded = await writeSyncStatus(
      integration.id,
      {
        syncStatus: 'FAILED',
        errorMessage: error instanceof Error ? error.message : 'Unknown error'
      },
      { ingestionFailed: true }
    )
    // Disconnected during the run: whatever failed, there is nothing left to retry.
    if (!recorded) {
      return integrationDisconnectedResult('Oura', { userId, startDate, endDate })
    }
    throw error
  }
}

const runAndRefreshFueling = withSyncFollowUps('IngestOura', runIngestOura)

registerTaskHandler('ingest-oura', runAndRefreshFueling)

export const ingestOuraTask = task({
  id: 'ingest-oura',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: runAndRefreshFueling
})

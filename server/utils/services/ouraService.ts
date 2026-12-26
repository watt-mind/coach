import { prisma } from '../db'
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
} from '../oura'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../date'
import { shouldIngestActivities, shouldIngestWellness } from '../integration-settings'
import { refreshFuelingAfterImport } from '../nutrition/refresh-stored-fueling'
import { workoutRepository } from '../repositories/workoutRepository'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { deduplicateAfterSync } from '../trigger-workout-deduplication'
import { normalizeTSS } from '../normalize-tss'
import { calculateWorkoutStress } from '../calculate-workout-stress'
import { triggerReadinessCheckIfNeeded } from './wellness-analysis'
import { bodyMeasurementService } from './bodyMeasurementService'

export const OuraService = {
  /**
   * Sync Oura data for a date range (usually for a specific day when webhook fires)
   * Since Oura daily endpoints are date-based, we sync the whole day.
   */
  async syncDay(userId: string, date: Date) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'oura'
        }
      }
    })

    if (!integration) {
      throw new Error(`Oura integration not found for user ${userId}`)
    }

    const settings = (integration.settings as Record<string, any> | null) || {}
    const wellnessEnabled = shouldIngestWellness(settings)

    // Oura v2 collections such as sleep and workout treat end_date as exclusive.
    const targetDateStr = formatDateUTC(date)
    const utcDate = new Date(`${targetDateStr}T00:00:00.000Z`)
    const start = utcDate
    const end = new Date(utcDate.getTime() + 86_400_000)

    // spo2Daily is optional; skip when the stored token scope is known to lack it.
    const canFetchSpO2 = !integration.scope || hasOuraScope(integration, 'spo2Daily')

    const [
      sleepData,
      sleepPeriodsData,
      activityData,
      readinessData,
      spo2Data,
      stressData,
      vo2maxData
    ] = wellnessEnabled
      ? await Promise.all([
          fetchOuraDailySleep(integration, start, end),
          fetchOuraSleepPeriods(integration, start, end),
          fetchOuraDailyActivity(integration, start, end),
          fetchOuraDailyReadiness(integration, start, end),
          canFetchSpO2 ? fetchOuraDailySpO2(integration, start, end) : Promise.resolve([]),
          fetchOuraDailyStress(integration, start, end),
          fetchOuraVO2Max(integration, start, end)
        ])
      : [[], [], [], [], [], [], []]

    const matchesTargetDay = <T extends { day?: string }>(records: T[]) =>
      records.filter((record) => !record.day || record.day === targetDateStr)

    const sleep = matchesTargetDay(sleepData)[0]
    const sleepPeriods = matchesTargetDay(sleepPeriodsData)
    const activity = matchesTargetDay(activityData)[0]
    const readiness = matchesTargetDay(readinessData)[0]
    const spo2 = matchesTargetDay(spo2Data)[0]
    const stress = matchesTargetDay(stressData)[0]
    const vo2max = matchesTargetDay(vo2maxData)[0]

    if (
      wellnessEnabled &&
      (sleep || activity || readiness || sleepPeriods.length > 0 || spo2 || stress || vo2max)
    ) {
      const wellness = normalizeOuraWellness(
        sleep,
        activity,
        readiness,
        sleepPeriods,
        userId,
        utcDate,
        {
          spo2,
          stress,
          vo2max
        }
      )

      if (wellness) {
        const { record } = await wellnessRepository.upsert(
          userId,
          wellness.date,
          wellness as any,
          wellness as any,
          'oura'
        )
        await bodyMeasurementService.recordWellnessMetrics(
          userId,
          {
            id: record.id,
            date: record.date,
            weight: wellness.weight,
            rawJson: wellness.rawJson,
            stored: record
          },
          'oura'
        )
        console.log(`[OuraService] Upserted wellness for ${targetDateStr}`)
      }
    }

    // 2. Fetch Workouts for that day
    if (shouldIngestActivities('oura', integration.ingestWorkouts, settings)) {
      const workouts = matchesTargetDay(await fetchOuraWorkouts(integration, start, end))
      for (const workout of workouts) {
        const normalized = normalizeOuraWorkout(workout, userId)
        if (normalized) {
          const upserted = await workoutRepository.upsert(
            userId,
            'oura',
            normalized.externalId,
            normalized as any,
            normalized as any
          )

          // TSS
          try {
            const tssResult = await normalizeTSS(upserted.record.id, userId)
            if (tssResult.tss !== null) {
              await calculateWorkoutStress(upserted.record.id, userId)
            }
          } catch (e) {
            console.error(`[OuraService] TSS failed for workout ${upserted.record.id}`, e)
          }
        }
      }
      if (workouts.length > 0) await deduplicateAfterSync(userId)
    }
  },

  async processWebhookEvent(userId: string, type: string, payload: any) {
    // Oura Webhook Payload Structure:
    // { event_type, data_type, object_id, user_id, event_time }
    // Usually it doesn't give the 'date' of the summary directly in the top level,
    // but maybe we can infer it or we fetch "recent" data.
    // However, for efficiency, knowing the date is better.
    // If 'object_id' is a date string (e.g. '2023-01-01'), that's easy.
    // Oura 'daily_sleep' IDs are usually UUIDs in V2, OR sometimes date strings in V1.
    // The spec V2 says IDs are UUIDs.

    // Strategy: Since we can't easily map UUID -> Date without querying,
    // and we want to ensure we have the latest data for the relevant period.
    // When we receive an update, it's usually for "today" or "yesterday".
    // So we will sync the last 3 days to be safe.

    console.log(`[OuraService] Processing ${type} for user ${userId}`)

    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)
    const yesterday = new Date(today.getTime() - 86_400_000)
    const twoDaysAgo = new Date(today.getTime() - 2 * 86_400_000)

    // Sync last 3 days
    await refreshFuelingAfterImport(userId, 'OuraWebhook', async () => {
      await OuraService.syncDay(userId, twoDaysAgo)
      await OuraService.syncDay(userId, yesterday)
      await OuraService.syncDay(userId, today)
    })

    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'oura'
        }
      },
      select: { settings: true }
    })

    if (shouldIngestWellness((integration?.settings as Record<string, any> | null) || {})) {
      await triggerReadinessCheckIfNeeded(userId)
    }

    return { handled: true, message: 'Synced last 3 days' }
  }
}

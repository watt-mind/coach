import { prisma } from '../db'
import {
  fetchOuraObjectDay,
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
    const integration = await prisma.integration.findUnique({
      where: { userId_provider: { userId, provider: 'oura' } }
    })
    const day = integration
      ? await fetchOuraObjectDay(integration, payload?.data_type, payload?.object_id)
      : null
    await refreshFuelingAfterImport(userId, 'OuraWebhook', async () => {
      if (day) {
        await OuraService.syncDay(userId, day)
        return
      }
      const today = getUserLocalDate(await getUserTimezone(userId))
      for (const daysAgo of [2, 1, 0])
        await OuraService.syncDay(userId, new Date(today.getTime() - daysAgo * 86_400_000))
    })

    if (shouldIngestWellness((integration?.settings as Record<string, any> | null) || {})) {
      await triggerReadinessCheckIfNeeded(userId)
    }

    return { handled: true, message: day ? `Synced ${formatDateUTC(day)}` : 'Synced last 3 days' }
  }
}

import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import { prisma } from '../server/utils/db'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestNutrition, shouldIngestWellness } from '../server/utils/integration-settings'
import { nutritionRepository } from '../server/utils/repositories/nutritionRepository'
import { saveImportedNutritionDay } from '../server/utils/nutrition/import-save'
import { nutritionPlanService } from '../server/utils/services/nutritionPlanService'
import { bodyMeasurementService } from '../server/utils/services/bodyMeasurementService'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { getUserTimezone, getUserLocalDate, toStoredDay } from '../server/utils/date'
import {
  fetchFitbitBodyFatLog,
  fetchFitbitBreathingRateSummary,
  fetchFitbitHeartRateIntraday,
  fetchFitbitHeartRateSummary,
  fetchFitbitFoodLog,
  fetchFitbitFoodGoals,
  fetchFitbitHrvSummary,
  fetchFitbitSleepLog,
  fetchFitbitSpO2Summary,
  fetchFitbitWaterLog,
  fetchFitbitWeightLog,
  hasStoredFitbitData,
  isFitbitPermissionError,
  mainFitbitSleep,
  mergeFitbitNutritionWithExisting,
  normalizeFitbitNutrition,
  normalizeFitbitWellness
} from '../server/utils/fitbit'
import { ensureFitbitWebhookSubscriptions } from '../server/utils/fitbit-subscriptions'
import { isIntegrationAuthError } from '../server/utils/integration-errors'
import { buildAuthFailureResult } from '../server/utils/ingestion-failure'
import { getUserNutritionSettings } from '../server/utils/nutrition/settings'
import type { IngestionResult } from './types'

/** The range of a usual sync. A sync of all apps covers three months. */
const OTHER_FOOD_RECHECK_DAYS = 7

function isFitbitFatalError(error: unknown): boolean {
  return (
    isIntegrationAuthError(error) ||
    (error instanceof Error && error.message.startsWith('FITBIT_RATE_LIMITED'))
  )
}

export const ingestFitbitTask = task({
  id: 'ingest-fitbit',
  queue: userIngestionQueue,
  maxDuration: 900,
  retry: {
    maxAttempts: 1
  },
  run: async (payload: {
    userId: string
    startDate: string
    endDate: string
    forceRefresh?: boolean
  }): Promise<IngestionResult> => {
    const { userId, startDate, endDate, forceRefresh = false } = payload

    logger.log('='.repeat(60))
    logger.log('🥗💤  FITBIT NUTRITION + WELLNESS SYNC STARTING')
    logger.log('='.repeat(60))
    logger.log(`User ID: ${userId}`)
    logger.log(`Date Range: ${startDate} to ${endDate}`)

    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'fitbit'
        }
      }
    })

    if (!integration) {
      logger.log('Fitbit integration not found for user; skipping ingestion', { userId })
      return integrationDisconnectedResult('Fitbit', { userId, startDate, endDate })
    }

    logger.log(`✓ Found Fitbit integration (ID: ${integration.id})`)

    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
      return integrationDisconnectedResult('Fitbit', { userId, startDate, endDate })
    }

    try {
      try {
        const subscriptionResult = await ensureFitbitWebhookSubscriptions(integration)
        if (subscriptionResult && subscriptionResult.failed.length > 0) {
          logger.warn('[Fitbit Ingest] Some webhook subscriptions failed', {
            failed: subscriptionResult.failed
          })
        }
      } catch (subscriptionError) {
        logger.warn('[Fitbit Ingest] Failed to ensure webhook subscriptions', {
          error: subscriptionError
        })
      }

      const settings = (integration.settings as Record<string, any> | null) || {}
      const nutritionEnabled = shouldIngestNutrition(settings)
      const wellnessEnabled = shouldIngestWellness(settings)
      if (!nutritionEnabled && !wellnessEnabled) {
        logger.log('[Fitbit Ingest] Nutrition and Wellness Disabled - Skipping')
        await writeSyncStatus(integration.id, {
          syncStatus: 'SUCCESS',
          lastSyncAt: new Date(),
          errorMessage: null
        })

        return {
          success: true,
          counts: {
            nutrition: 0,
            wellness: 0
          },
          userId,
          startDate,
          endDate
        }
      }

      const timezone = await getUserTimezone(userId)
      const nutritionSettings = await getUserNutritionSettings(userId)
      logger.log(`User timezone: ${timezone}`)

      // Fitbit data is per calendar day, so the range is too: the athlete's local days.
      const start = toStoredDay(new Date(startDate), timezone)
      const end = toStoredDay(new Date(endDate), timezone)
      const localToday = getUserLocalDate(timezone)
      const historicalEnd = end > localToday ? localToday : end

      const dates: string[] = []
      const currentDate = new Date(start)

      while (currentDate <= historicalEnd) {
        const year = currentDate.getUTCFullYear()
        const month = String(currentDate.getUTCMonth() + 1).padStart(2, '0')
        const day = String(currentDate.getUTCDate()).padStart(2, '0')
        dates.push(`${year}-${month}-${day}`)
        currentDate.setUTCDate(currentDate.getUTCDate() + 1)
      }

      if (dates.length === 0) {
        logger.warn('No Fitbit dates to process after capping to today in user timezone', {
          startDate,
          endDate,
          cappedEndDate: historicalEnd.toISOString()
        })

        await writeSyncStatus(integration.id, {
          syncStatus: 'SUCCESS',
          lastSyncAt: new Date(),
          errorMessage: null
        })

        return {
          success: true,
          counts: {
            nutrition: 0,
            wellness: 0
          },
          userId,
          startDate,
          endDate
        }
      }

      // Process most recent days first
      dates.reverse()

      logger.log('-'.repeat(60))
      logger.log(`📅 Generated ${dates.length} dates to process`)
      logger.log(`   First: ${dates[0]}`)
      logger.log(`   Last: ${dates[dates.length - 1]}`)
      logger.log('-'.repeat(60))

      let nutritionUpsertedCount = 0
      let wellnessUpsertedCount = 0
      let skippedCount = 0
      let errorCount = 0
      let firstError: unknown = null

      let foodGoals: any = null

      if (nutritionEnabled) {
        try {
          foodGoals = await fetchFitbitFoodGoals(integration)
        } catch (error) {
          if (isFitbitFatalError(error)) throw error
          logger.warn('No Fitbit food goals; importing without them', { error })
        }
      }

      const intradayHeartRateEnabled =
        process.env.FITBIT_ENABLE_INTRADAY_HEART_RATE === 'true' &&
        `${integration.scope || ''}`.toLowerCase().includes('heartrate')
      const wellnessCallDelayMs = 200
      type Intraday = Awaited<ReturnType<typeof fetchFitbitHeartRateIntraday>>
      // Days run newest first. Yesterday's evening is part of the next day's full response.
      let cachedDay: { date: string; data: Intraday } | undefined
      const intraday = async (day: string) => {
        if (cachedDay?.date === day) return cachedDay.data
        const data = await fetchFitbitHeartRateIntraday(integration, day)
        cachedDay = { date: day, data }
        return data
      }

      for (const date of dates) {
        try {
          const dateObj = new Date(
            Date.UTC(
              parseInt(date.split('-')[0]!),
              parseInt(date.split('-')[1]!) - 1,
              parseInt(date.split('-')[2]!)
            )
          )
          const today = new Date()
          const daysDiff = Math.floor((today.getTime() - dateObj.getTime()) / (1000 * 60 * 60 * 24))
          const isRecentDate = daysDiff <= 2
          const shouldForceFetch = forceRefresh || isRecentDate
          let hasExistingNutrition = false
          let hasExistingWellness = false

          if (!shouldForceFetch) {
            const [existingNutrition, existingWellness] = await Promise.all([
              nutritionEnabled ? nutritionRepository.getByDate(userId, dateObj) : null,
              wellnessEnabled ? wellnessRepository.getByDate(userId, dateObj) : null
            ])

            // Food logged here or by another app says nothing about what Fitbit has. Such a day
            // costs two of the 150 requests an hour at every sync, so only the last days are asked.
            hasExistingNutrition =
              !nutritionEnabled ||
              hasStoredFitbitData(existingNutrition) ||
              (daysDiff > OTHER_FOOD_RECHECK_DAYS &&
                !!(
                  existingNutrition?.calories ||
                  existingNutrition?.breakfast ||
                  existingNutrition?.lunch
                ))

            hasExistingWellness =
              !wellnessEnabled ||
              (!!existingWellness &&
                !!(
                  existingWellness.hrv ||
                  existingWellness.restingHr ||
                  existingWellness.sleepHours ||
                  existingWellness.sleepSecs ||
                  existingWellness.sleepQuality
                ))

            if (hasExistingNutrition && hasExistingWellness) {
              skippedCount++
              logger.log(`[${date}] ✓ Existing nutrition + wellness data - skipping (older date)`)
              continue
            }
          } else {
            logger.log(`[${date}] Recent or webhook date - will update even if data exists`)
          }

          const shouldFetchNutrition =
            nutritionEnabled && (shouldForceFetch || !hasExistingNutrition)
          const shouldFetchWellness = wellnessEnabled && (shouldForceFetch || !hasExistingWellness)

          logger.log(`[${date}] Fetching Fitbit nutrition + wellness logs...`)

          let foodLog: Awaited<ReturnType<typeof fetchFitbitFoodLog>> | null = null
          let waterLog: Awaited<ReturnType<typeof fetchFitbitWaterLog>> | null = null
          let nutritionMissing = false

          if (shouldFetchNutrition) {
            try {
              foodLog = await fetchFitbitFoodLog(integration, date)
              // Small delay to avoid immediate back-to-back rate limit hits
              await new Promise((resolve) => setTimeout(resolve, 300))
              waterLog = await fetchFitbitWaterLog(integration, date)
            } catch (error) {
              if (isFitbitFatalError(error)) throw error
              // Saving the day without the food or the water would erase what is stored.
              nutritionMissing = true
              if (isFitbitPermissionError(error)) {
                logger.warn(`[${date}] Fitbit nutrition scope not granted; skipping nutrition`, {
                  error
                })
              } else {
                errorCount++
                firstError ??= error
                logger.warn(`[${date}] Failed to fetch Fitbit nutrition logs`, { error })
              }
            }
          }

          let sleepLog: Awaited<ReturnType<typeof fetchFitbitSleepLog>> | null = null
          let hrvSummary: Awaited<ReturnType<typeof fetchFitbitHrvSummary>> | null = null
          let heartRateSummary: Awaited<ReturnType<typeof fetchFitbitHeartRateSummary>> | null =
            null
          let heartRateIntraday: Intraday = null
          let previousHeartRate: Intraday = null
          let weightLog: Awaited<ReturnType<typeof fetchFitbitWeightLog>> | null = null
          let bodyFatLog: Awaited<ReturnType<typeof fetchFitbitBodyFatLog>> | null = null
          let spO2Summary: Awaited<ReturnType<typeof fetchFitbitSpO2Summary>> | null = null
          let breathingRateSummary: Awaited<
            ReturnType<typeof fetchFitbitBreathingRateSummary>
          > | null = null

          if (shouldFetchWellness) {
            const pauseBetweenWellnessCalls = async () =>
              await new Promise((resolve) => setTimeout(resolve, wellnessCallDelayMs))
            const recordWellnessError = (label: string, error: unknown) => {
              if (isFitbitFatalError(error)) throw error
              if (isFitbitPermissionError(error)) {
                logger.warn(`[${date}] Fitbit ${label} scope not granted`, { error })
                return
              }
              errorCount++
              firstError ??= error
              logger.warn(`[${date}] Failed to fetch Fitbit ${label}`, { error })
            }

            try {
              sleepLog = await fetchFitbitSleepLog(integration, date)
            } catch (error) {
              recordWellnessError('sleep log', error)
            }
            await pauseBetweenWellnessCalls()

            try {
              hrvSummary = await fetchFitbitHrvSummary(integration, date)
            } catch (error) {
              recordWellnessError('HRV summary', error)
            }
            await pauseBetweenWellnessCalls()

            try {
              heartRateSummary = await fetchFitbitHeartRateSummary(integration, date)
            } catch (error) {
              recordWellnessError('heart-rate summary', error)
            }
            await pauseBetweenWellnessCalls()

            if (intradayHeartRateEnabled) {
              try {
                heartRateIntraday = await intraday(date)
                const evening = mainFitbitSleep(sleepLog)?.startTime?.slice(0, 10)
                if (evening && evening < date) {
                  await pauseBetweenWellnessCalls()
                  previousHeartRate = await intraday(evening)
                }
              } catch (error) {
                recordWellnessError('intraday heart-rate', error)
              }

              await pauseBetweenWellnessCalls()
            }

            try {
              weightLog = await fetchFitbitWeightLog(integration, date)
            } catch (error) {
              recordWellnessError('weight log', error)
            }
            await pauseBetweenWellnessCalls()

            try {
              bodyFatLog = await fetchFitbitBodyFatLog(integration, date)
            } catch (error) {
              recordWellnessError('body-fat log', error)
            }
            await pauseBetweenWellnessCalls()

            try {
              spO2Summary = await fetchFitbitSpO2Summary(integration, date)
            } catch (error) {
              recordWellnessError('SpO2 summary', error)
            }
            await pauseBetweenWellnessCalls()

            try {
              breathingRateSummary = await fetchFitbitBreathingRateSummary(integration, date)
            } catch (error) {
              recordWellnessError('respiration summary', error)
            }
          }

          const foodsCount = foodLog?.foods?.length || 0
          const calories = foodLog?.summary?.calories || 0
          const water = waterLog?.summary?.water || 0

          // An empty day is still merged when Fitbit data is stored for it, so that food and water
          // deleted in Fitbit disappear here too.
          const hasNutritionData =
            shouldFetchNutrition &&
            !nutritionMissing &&
            (!(foodsCount === 0 && calories === 0 && water === 0) ||
              hasStoredFitbitData(await nutritionRepository.getByDate(userId, dateObj)))

          const wellness = normalizeFitbitWellness(
            sleepLog,
            hrvSummary,
            heartRateSummary,
            heartRateIntraday,
            weightLog,
            bodyFatLog,
            spO2Summary,
            breathingRateSummary,
            userId,
            date,
            previousHeartRate
          )

          const hasWellnessData = !!wellness

          if (!hasNutritionData && !hasWellnessData) {
            skippedCount++
            logger.log(`[${date}] ⊘ Skipping - no nutrition or wellness data logged`)
            continue
          }

          if (hasNutritionData) {
            const nutrition = normalizeFitbitNutrition(foodLog, waterLog, foodGoals, userId, date, {
              mealPattern: nutritionSettings.mealPattern,
              timezone
            })

            await saveImportedNutritionDay(userId, nutrition.date, (existing) =>
              mergeFitbitNutritionWithExisting(nutrition, existing)
            )
            await nutritionPlanService.reconcileAfterChange(userId, nutrition.date, timezone)
            nutritionUpsertedCount++
          }

          if (wellness) {
            const { record } = await wellnessRepository.upsert(
              userId,
              wellness.date,
              wellness as any,
              wellness as any,
              'fitbit'
            )
            const weight = record.weight === wellness.weight ? wellness.weight : null
            const bodyFat = record.bodyFat === wellness.bodyFat ? wellness.bodyFat : null
            if (weight != null || bodyFat != null) {
              await bodyMeasurementService.recordWellnessMetrics(
                userId,
                {
                  id: record.id,
                  date: record.date,
                  weight,
                  bodyFat,
                  stored: record
                },
                'fitbit'
              )
            }
            wellnessUpsertedCount++
          }

          logger.log(
            `[${date}] ✓ Synced successfully (nutrition: ${hasNutritionData ? 'yes' : 'no'}, wellness: ${hasWellnessData ? 'yes' : 'no'})`
          )

          // Throttle between days to reduce rate limit pressure
          await new Promise((resolve) => setTimeout(resolve, 500))
        } catch (error) {
          errorCount++
          firstError ??= error
          logger.error(`[${date}] ✖ Error processing date`, { error })

          if (isFitbitFatalError(error)) {
            logger.warn('[Fitbit] Fatal or rate-limit error. Aborting remaining dates.')
            throw error
          }
        }
      }

      if (errorCount > 0) {
        throw firstError instanceof Error
          ? firstError
          : new Error(`Fitbit sync encountered ${errorCount} error(s)`)
      }

      logger.log('='.repeat(60))
      logger.log('✅ FITBIT SYNC COMPLETED')
      logger.log(`   Nutrition upserted: ${nutritionUpsertedCount}`)
      logger.log(`   Wellness upserted: ${wellnessUpsertedCount}`)
      logger.log(`   Skipped: ${skippedCount}`)
      logger.log(`   Errors: ${errorCount}`)
      logger.log('='.repeat(60))

      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })

      return {
        success: true,
        counts: {
          nutrition: nutritionUpsertedCount,
          wellness: wellnessUpsertedCount
        },
        userId,
        startDate,
        endDate
      }
    } catch (error) {
      const authFailure = buildAuthFailureResult(error, { userId, startDate, endDate })
      if (authFailure) {
        logger.warn('Fitbit authorization expired or revoked', {
          integrationId: integration.id,
          message: authFailure.message
        })
        await writeSyncStatus(
          integration.id,
          {
            syncStatus: 'FAILED',
            errorMessage: authFailure.message
          },
          { ingestionFailed: true }
        )
        return authFailure
      }

      const isRateLimited =
        error instanceof Error && error.message.startsWith('FITBIT_RATE_LIMITED')

      logger.error('Error ingesting Fitbit nutrition data', { error, isRateLimited })

      let errorMessage = error instanceof Error ? error.message : 'Unknown error'
      let syncStatus: string = 'FAILED'

      if (isRateLimited) {
        syncStatus = 'RATE_LIMITED'
        const match = errorMessage.match(/FITBIT_RATE_LIMITED_RESET_(\d+)/)
        if (match?.[1]) {
          const resetSeconds = parseInt(match[1], 10)
          const resetMinutes = Math.max(1, Math.ceil(resetSeconds / 60))
          errorMessage = `Rate limited by Fitbit. Try again in ~${resetMinutes} minute${
            resetMinutes === 1 ? '' : 's'
          }.`
        } else {
          errorMessage = 'Rate limited by Fitbit. Try again later.'
        }
      }

      await writeSyncStatus(
        integration.id,
        {
          syncStatus,
          errorMessage
        },
        { ingestionFailed: !isRateLimited }
      )

      if (isRateLimited) {
        return {
          success: false,
          counts: {},
          message: errorMessage,
          userId,
          startDate,
          endDate
        }
      }

      throw error
    }
  }
})

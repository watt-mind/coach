import { readinessOutOf } from '../../../shared/readiness'
import { getReadinessScale } from '../../utils/readiness-scale'
import { usesPower } from '../../../shared/power-use'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { withoutClearedMetrics } from '../../utils/cleared-legacy-metrics'
import { sportSettingsRepository } from '../../utils/repositories/sportSettingsRepository'
import { wellnessRepository } from '../../utils/repositories/wellnessRepository'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { calculateAge, formatDateUTC, getUserLocalDate, getUserTimezone } from '../../utils/date'
import {
  applyMeasurementCorrections,
  getLatestEditedMeasurement
} from '../../utils/services/bodyMeasurementService'
import { bodyMetricResolver } from '../../utils/services/bodyMetricResolver'
import { normalizeStressScore } from '../../utils/wellness'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:read'])

  try {
    const timezone = user.timezone || (await getUserTimezone(user.id))
    // Wellness and daily metrics are calendar days: nothing after the athlete's today.
    const latestAllowedDate = getUserLocalDate(timezone)

    const [
      sportSettings,
      wellness,
      storedDailyMetric,
      latestSleepWellness,
      storedSleepDailyMetric,
      latestBodyFatWellness,
      effectiveWeight,
      reportCount,
      integrations,
      oauthConsents,
      workoutCount,
      nutritionCount,
      wellnessCount,
      latestWorkout,
      powerWorkout
    ] = await Promise.all([
      // Get Sport Settings via Repository (ensures Default exists)
      sportSettingsRepository.getByUserId(user.id),
      // Query most recent wellness record with any meaningful values (not only resting HR)
      prisma.wellness.findFirst({
        where: {
          userId: user.id,
          date: {
            lte: latestAllowedDate
          },
          OR: [
            { restingHr: { not: null } },
            { hrv: { not: null } },
            { weight: { not: null } },
            { bodyFat: { not: null } },
            { readiness: { not: null } },
            { sleepHours: { not: null } },
            { sleepSecs: { not: null } },
            { recoveryScore: { not: null } },
            { spO2: { not: null } },
            { respiration: { not: null } },
            { skinTemp: { not: null } },
            { vo2max: { not: null } },
            { sleepDeepSecs: { not: null } },
            { sleepRemSecs: { not: null } },
            { sleepLightSecs: { not: null } },
            { sleepAwakeSecs: { not: null } },
            { systolic: { not: null } },
            { diastolic: { not: null } },
            { fatigue: { not: null } },
            { stress: { not: null } },
            { mood: { not: null } }
          ]
        },
        orderBy: { date: 'desc' },
        select: {
          date: true,
          restingHr: true,
          hrv: true,
          weight: true,
          bodyFat: true,
          readiness: true,
          sleepHours: true,
          sleepSecs: true,
          recoveryScore: true,
          spO2: true,
          respiration: true,
          skinTemp: true,
          vo2max: true,
          sleepDeepSecs: true,
          sleepRemSecs: true,
          sleepLightSecs: true,
          sleepAwakeSecs: true,
          systolic: true,
          diastolic: true,
          fatigue: true,
          stress: true,
          mood: true,
          lastSource: true,
          history: true
        }
      }),
      // Also check DailyMetric as fallback
      prisma.dailyMetric.findFirst({
        where: {
          userId: user.id,
          date: {
            lte: latestAllowedDate
          },
          OR: [
            { restingHr: { not: null } },
            { hrv: { not: null } },
            { recoveryScore: { not: null } },
            { hoursSlept: { not: null } },
            { spO2: { not: null } },
            { sleepDeepSecs: { not: null } },
            { sleepRemSecs: { not: null } },
            { sleepLightSecs: { not: null } },
            { sleepAwakeSecs: { not: null } }
          ]
        },
        orderBy: { date: 'desc' },
        select: {
          date: true,
          restingHr: true,
          hrv: true,
          recoveryScore: true,
          hoursSlept: true,
          spO2: true,
          sleepDeepSecs: true,
          sleepRemSecs: true,
          sleepLightSecs: true,
          sleepAwakeSecs: true,
          source: true
        }
      }),

      // Sleep can arrive later than readiness/recovery. Resolve duration independently so a
      // newer, sparse wellness row does not hide the latest valid sleep record and its stages.
      prisma.wellness.findFirst({
        where: {
          userId: user.id,
          date: {
            lte: latestAllowedDate
          },
          OR: [{ sleepHours: { not: null } }, { sleepSecs: { not: null } }]
        },
        orderBy: { date: 'desc' },
        select: {
          date: true,
          sleepHours: true,
          sleepSecs: true,
          sleepDeepSecs: true,
          sleepRemSecs: true,
          sleepLightSecs: true,
          sleepAwakeSecs: true
        }
      }),
      prisma.dailyMetric.findFirst({
        where: {
          userId: user.id,
          date: {
            lte: latestAllowedDate
          },
          hoursSlept: { not: null }
        },
        orderBy: { date: 'desc' },
        select: {
          date: true,
          hoursSlept: true,
          sleepDeepSecs: true,
          sleepRemSecs: true,
          sleepLightSecs: true,
          sleepAwakeSecs: true
        }
      }),
      prisma.wellness.findFirst({
        where: {
          userId: user.id,
          date: {
            lte: latestAllowedDate
          },
          bodyFat: { not: null }
        },
        orderBy: { date: 'desc' },
        select: { id: true, date: true, bodyFat: true }
      }),
      bodyMetricResolver.resolveEffectiveWeight(user.id, {
        weight: user.weight,
        weightSourceMode: user.weightSourceMode,
        weightUnits: user.weightUnits
      }),
      prisma.report.count({
        where: {
          userId: user.id,
          status: 'COMPLETED'
        }
      }),
      prisma.integration.findMany({
        where: { userId: user.id },
        select: {
          provider: true,
          lastSyncAt: true
        }
      }),
      prisma.oAuthConsent.findMany({
        where: { userId: user.id },
        select: {
          scopes: true,
          app: {
            select: {
              name: true
            }
          }
        }
      }),
      workoutRepository.count(user.id),
      nutritionRepository.count(user.id),
      wellnessRepository.count(user.id),
      prisma.workout.findFirst({
        where: { userId: user.id },
        orderBy: { date: 'desc' },
        select: { date: true }
      }),
      prisma.workout.findFirst({
        where: {
          userId: user.id,
          isDuplicate: false,
          OR: [{ averageWatts: { gt: 0 } }, { normalizedPower: { gt: 0 } }]
        },
        select: { id: true }
      })
    ])

    // What the athlete cleared on a wellness day does not come back from the legacy metrics
    const [dailyMetric] = await withoutClearedMetrics(
      user.id,
      storedDailyMetric ? [storedDailyMetric] : []
    )
    const [latestSleepDailyMetric] = await withoutClearedMetrics(
      user.id,
      storedSleepDailyMetric ? [storedSleepDailyMetric] : []
    )

    const defaultProfile = sportSettings.find((s: any) => s.isDefault)

    // Determine which record is more recent or use Wellness as primary
    let wellnessData: any = null
    let wellnessDate = null

    if (wellness && dailyMetric) {
      // If we have both, take the more recent one
      if (new Date(wellness.date).getTime() >= new Date(dailyMetric.date).getTime()) {
        wellnessData = wellness
        wellnessDate = wellness.date
      } else {
        // DailyMetric is newer, use that
        wellnessData = {
          date: dailyMetric.date,
          restingHr: dailyMetric.restingHr,
          hrv: dailyMetric.hrv,
          weight: null,
          bodyFat: null,
          readiness: null,
          sleepHours: dailyMetric.hoursSlept,
          sleepSecs: null,
          recoveryScore: dailyMetric.recoveryScore,
          spO2: dailyMetric.spO2,
          sleepDeepSecs: dailyMetric.sleepDeepSecs,
          sleepRemSecs: dailyMetric.sleepRemSecs,
          sleepLightSecs: dailyMetric.sleepLightSecs,
          sleepAwakeSecs: dailyMetric.sleepAwakeSecs,
          respiration: null,
          skinTemp: null,
          vo2max: null,
          systolic: null,
          diastolic: null,
          fatigue: null,
          stress: null,
          mood: null
        }
        wellnessDate = dailyMetric.date
      }
    } else if (wellness) {
      wellnessData = wellness
      wellnessDate = wellness.date
    } else if (dailyMetric) {
      wellnessData = {
        date: dailyMetric.date,
        restingHr: dailyMetric.restingHr,
        hrv: dailyMetric.hrv,
        weight: null,
        bodyFat: null,
        readiness: null,
        sleepHours: dailyMetric.hoursSlept,
        sleepSecs: null,
        recoveryScore: dailyMetric.recoveryScore,
        spO2: dailyMetric.spO2,
        sleepDeepSecs: dailyMetric.sleepDeepSecs,
        sleepRemSecs: dailyMetric.sleepRemSecs,
        sleepLightSecs: dailyMetric.sleepLightSecs,
        sleepAwakeSecs: dailyMetric.sleepAwakeSecs,
        respiration: null,
        skinTemp: null,
        vo2max: null,
        systolic: null,
        diastolic: null,
        fatigue: null,
        stress: null,
        mood: null
      }
      wellnessDate = dailyMetric.date
    }

    const age = calculateAge(user.dob, timezone)
    const estimatedMaxHR = age ? 220 - age : null
    const todayLocal = getUserLocalDate(timezone)
    const latestWellnessDateKey = wellnessDate ? formatDateUTC(wellnessDate, 'yyyy-MM-dd') : null
    const todayLocalKey = formatDateUTC(todayLocal, 'yyyy-MM-dd')
    const hasCurrentDayWellness = latestWellnessDateKey === todayLocalKey

    const recentRestingHR = wellnessData?.restingHr ?? null
    const recentHRV = wellnessData?.hrv ?? null
    const recentWeight = effectiveWeight.value
    let bodyFatDays = latestBodyFatWellness ? [latestBodyFatWellness] : []
    let recentBodyFat: number | null = null
    let bodyFatDate: Date | null = null
    // A reading deleted in Measurements leaves its day without one: then the one before counts
    while (bodyFatDays.length > 0) {
      const measured = await applyMeasurementCorrections(user.id, bodyFatDays)
      const shown = measured.find((day) => day.bodyFat != null)
      recentBodyFat = shown?.bodyFat ?? null
      bodyFatDate = shown?.date ?? null
      const oldest = bodyFatDays.at(-1)!
      if (recentBodyFat !== null || oldest.bodyFat == null) break
      bodyFatDays = await prisma.wellness.findMany({
        where: { userId: user.id, date: { lt: oldest.date }, bodyFat: { not: null } },
        orderBy: { date: 'desc' },
        take: 100,
        select: { id: true, date: true, bodyFat: true }
      })
    }

    // A reading moved to a later day in Measurements counts, whatever that day's record holds
    const edited = await getLatestEditedMeasurement(user.id, 'body_fat_pct', latestAllowedDate)
    if (
      edited &&
      (!bodyFatDate ||
        formatDateUTC(edited.recordedAt, 'yyyy-MM-dd') > formatDateUTC(bodyFatDate, 'yyyy-MM-dd'))
    ) {
      recentBodyFat = edited.value
    }

    const dailyMetricSleepData = latestSleepDailyMetric
      ? {
          date: latestSleepDailyMetric.date,
          sleepHours: latestSleepDailyMetric.hoursSlept,
          sleepSecs: null,
          sleepDeepSecs: latestSleepDailyMetric.sleepDeepSecs,
          sleepRemSecs: latestSleepDailyMetric.sleepRemSecs,
          sleepLightSecs: latestSleepDailyMetric.sleepLightSecs,
          sleepAwakeSecs: latestSleepDailyMetric.sleepAwakeSecs
        }
      : null

    let latestSleepData = latestSleepWellness ?? dailyMetricSleepData
    if (
      latestSleepWellness &&
      dailyMetricSleepData &&
      new Date(dailyMetricSleepData.date).getTime() > new Date(latestSleepWellness.date).getTime()
    ) {
      latestSleepData = dailyMetricSleepData
    }

    const recentSleep =
      latestSleepData?.sleepHours ??
      (latestSleepData?.sleepSecs != null
        ? Math.round((latestSleepData.sleepSecs / 3600) * 10) / 10
        : null)
    const recentSleepDate = latestSleepData?.date ?? null
    const recentRecoveryScore = wellnessData?.recoveryScore ?? null
    const wellnessSource = wellnessData?.lastSource || wellnessData?.source || null
    const latestWellnessDate = wellnessDate

    // Additional wellness fields
    const recentSpO2 = wellnessData?.spO2 ?? null
    const recentRespiration = wellnessData?.respiration ?? null
    const recentSkinTemp = wellnessData?.skinTemp ?? null
    const recentVo2max = wellnessData?.vo2max ?? null
    const recentSleepDeep = latestSleepData?.sleepDeepSecs ?? null
    const recentSleepRem = latestSleepData?.sleepRemSecs ?? null
    const recentSleepLight = latestSleepData?.sleepLightSecs ?? null
    const recentSleepAwake = latestSleepData?.sleepAwakeSecs ?? null
    const recentSystolic = wellnessData?.systolic ?? null
    const recentDiastolic = wellnessData?.diastolic ?? null
    const recentReadiness = wellnessData?.readiness ?? null
    const recentFatigue = wellnessData?.fatigue ?? null
    const recentStress = normalizeStressScore(wellnessData?.stress ?? null)
    const recentMood = wellnessData?.mood ?? null

    // Calculate 7-day HRV average and readiness scale in parallel when needed
    const [weekWellness, readinessScale] = await Promise.all([
      wellnessDate
        ? (() => {
            const sevenDaysAgo = new Date(wellnessDate)
            sevenDaysAgo.setUTCDate(wellnessDate.getUTCDate() - 6)
            return wellnessRepository.getForUser(user.id, {
              startDate: sevenDaysAgo,
              endDate: wellnessDate,
              select: {
                hrv: true
              }
            })
          })()
        : Promise.resolve([]),
      recentReadiness != null ? getReadinessScale(user.id) : Promise.resolve(null)
    ])

    let avgRecentHRV = null
    if (weekWellness.length > 0) {
      const hrvValues = weekWellness.map((w) => w.hrv).filter((v) => v != null) as number[]

      if (hrvValues.length > 0) {
        avgRecentHRV = hrvValues.reduce((a, b) => a + b, 0) / hrvValues.length
      }
    }

    // Determine which integrations provide data for each category
    const workoutProviders: string[] = []
    const nutritionProviders: string[] = []
    const wellnessProviders: string[] = []

    for (const integration of integrations) {
      switch (integration.provider) {
        case 'intervals':
          workoutProviders.push('Intervals.icu')
          wellnessProviders.push('Intervals.icu')
          break
        case 'strava':
          workoutProviders.push('Strava')
          break
        case 'liftosaur':
          workoutProviders.push('Liftosaur')
          break
        case 'yazio':
          nutritionProviders.push('Yazio')
          break
        case 'whoop':
          wellnessProviders.push('Whoop')
          break
        case 'garmin':
          workoutProviders.push('Garmin')
          wellnessProviders.push('Garmin')
          break
      }
    }

    for (const consent of oauthConsents) {
      const appName = consent.app.name

      if (consent.scopes.includes('workout:write')) {
        workoutProviders.push(appName)
      }

      if (consent.scopes.includes('nutrition:write')) {
        nutritionProviders.push(appName)
      }

      if (consent.scopes.includes('health:write')) {
        wellnessProviders.push(appName)
      }
    }

    const uniqueProviders = (providers: string[]) => Array.from(new Set(providers))

    // Identify missing critical fields
    const missingFields: string[] = []
    const effectiveFtp = defaultProfile?.ftp || user.ftp
    const effectiveMaxHr = defaultProfile?.maxHr || user.maxHr
    const effectiveRestingHr = recentRestingHR || defaultProfile?.restingHr || user.restingHr

    const athleteUsesPower = usesPower({
      hasPowerData: Boolean(powerWorkout),
      ftp: effectiveFtp,
      profiles: sportSettings as { ftp?: number | null; types?: string[] | null }[]
    })

    if (!effectiveFtp && athleteUsesPower) missingFields.push('Functional Threshold Power (FTP)')
    if (!recentWeight) missingFields.push('Weight')
    if (!effectiveMaxHr || !effectiveRestingHr) missingFields.push('Heart Rate Settings (HRR)')

    // Check if default profile has zones configured
    if (
      !defaultProfile ||
      !defaultProfile.hrZones ||
      (defaultProfile.hrZones as any[]).length === 0
    ) {
      missingFields.push('Training Zones')
    }

    const response = {
      connected: true,
      hasReports: reportCount > 0,
      missingFields,
      usesPower: athleteUsesPower,
      dataSyncStatus: {
        workouts: workoutCount > 0,
        nutrition: nutritionCount > 0,
        wellness: wellnessCount > 0,
        workoutCount,
        nutritionCount,
        wellnessCount,
        workoutProviders: uniqueProviders(workoutProviders),
        nutritionProviders: uniqueProviders(nutritionProviders),
        wellnessProviders: uniqueProviders(wellnessProviders)
      },
      profile: {
        id: user.id,
        timezone,
        name: user.name,
        country: user.country,
        age: age,
        weight: recentWeight,
        profileWeight: effectiveWeight.profileWeight,
        latestWellnessWeight: effectiveWeight.latestWellnessWeight,
        weightSourceMode: effectiveWeight.weightSourceMode,
        recentWeightSource: effectiveWeight.source,
        weightUnits: user.weightUnits,
        height: user.height,
        heightUnits: user.heightUnits,
        distanceUnits: user.distanceUnits,
        temperatureUnits: user.temperatureUnits,
        ftp: effectiveFtp,
        restingHr: effectiveRestingHr,
        maxHr: effectiveMaxHr,
        estimatedMaxHR,
        recentHRV,
        lthr: defaultProfile?.lthr || user.lthr,
        avgRecentHRV: avgRecentHRV ? Math.round(avgRecentHRV * 10) / 10 : null,
        recentSleep,
        recentSleepDate: recentSleepDate?.toISOString() ?? null,
        recentBodyFat,
        recentRecoveryScore,
        recentSpO2,
        recentRespiration,
        recentSkinTemp,
        recentVo2max,
        recentSleepDeep,
        recentSleepRem,
        recentSleepLight,
        recentSleepAwake,
        recentSystolic,
        recentDiastolic,
        recentReadiness,
        recentReadinessOutOf:
          recentReadiness == null
            ? null
            : readinessOutOf(recentReadiness, {
                ...wellnessData,
                readinessScale
              }),
        recentFatigue,
        recentStress,
        recentMood,
        wellnessSource,
        latestWellnessDate: latestWellnessDate?.toISOString() ?? null,
        hasCurrentDayWellness,

        profileLastUpdated: user.profileLastUpdated?.toISOString() ?? null,
        latestWorkoutDate: latestWorkout?.date.toISOString() ?? null,
        nutritionTrackingEnabled: user.nutritionTrackingEnabled,
        uiLanguage: user.uiLanguage,
        language: user.language,
        sportSettings // Return for frontend context
      }
    }

    return response
  } catch (error) {
    console.error('Error fetching dashboard profile:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch profile data'
    })
  }
})

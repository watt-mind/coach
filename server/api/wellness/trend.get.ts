import { toSleepHours } from '../../../shared/sleep-quality'
import { getSleepHistories } from '../../utils/recorded-sleep'
import { recordedSleepHours } from '../../utils/wellness-edits'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { withoutClearedMetrics } from '../../utils/cleared-legacy-metrics'
import { readinessOutOf } from '../../../shared/readiness'
import { getReadinessHistories, getReadinessScale } from '../../utils/readiness-scale'
import {
  applyMeasurementCorrections,
  getMeasurementsOnOtherDays
} from '../../utils/services/bodyMeasurementService'
import { wellnessRepository } from '../../utils/repositories/wellnessRepository'

const MAX_RANGE_DAYS = 3650

defineRouteMeta({
  openAPI: {
    tags: ['Wellness'],
    summary: 'Get wellness trends',
    description:
      'Returns daily wellness metrics for a specified date range of at most 3650 days, with startDate not after endDate.',
    inputSchema: [
      {
        name: 'startDate',
        in: 'query',
        required: true,
        schema: { type: 'string', format: 'date-time' }
      },
      {
        name: 'endDate',
        in: 'query',
        required: true,
        schema: { type: 'string', format: 'date-time' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  date: { type: 'string' },
                  hrv: { type: 'number', nullable: true },
                  restingHr: { type: 'integer', nullable: true },
                  hoursSlept: { type: 'number', nullable: true },
                  sleepScore: { type: 'integer', nullable: true },
                  recoveryScore: { type: 'integer', nullable: true },
                  readiness: { type: 'integer', nullable: true },
                  readinessOutOf: {
                    type: 'integer',
                    enum: [10, 100],
                    description:
                      'The scale of a readiness up to 10. A larger one is always out of 100.'
                  },
                  weight: { type: 'number', nullable: true },
                  spO2: { type: 'number', nullable: true },
                  systolic: { type: 'integer', nullable: true },
                  stress: { type: 'integer', nullable: true },
                  mood: { type: 'integer', nullable: true },
                  vo2max: { type: 'number', nullable: true },
                  fatigue: { type: 'integer', nullable: true },
                  bodyFat: { type: 'number', nullable: true },
                  respiration: { type: 'number', nullable: true },
                  skinTemp: { type: 'number', nullable: true }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid date range' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:read'])

  const query = getQuery(event)
  const startDate = query.startDate ? new Date(query.startDate as string) : null
  const endDate = query.endDate ? new Date(query.endDate as string) : null

  if (!startDate || !endDate || isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    throw createError({
      statusCode: 400,
      message: 'Valid startDate and endDate parameters are required'
    })
  }

  const rangeMs = endDate.getTime() - startDate.getTime()
  if (rangeMs < 0 || rangeMs > MAX_RANGE_DAYS * 86_400_000) {
    throw createError({
      statusCode: 400,
      message: `startDate must not be after endDate, and the range is at most ${MAX_RANGE_DAYS} days`
    })
  }

  const userId = user.id

  const [storedWellness, storedMetrics] = await Promise.all([
    wellnessRepository.getForUser(userId, {
      startDate,
      endDate,
      orderBy: { date: 'asc' },
      select: {
        id: true,
        date: true,
        hrv: true,
        restingHr: true,
        sleepHours: true,
        sleepSecs: true,
        sleepScore: true,
        recoveryScore: true,
        readiness: true,
        lastSource: true,
        weight: true,
        spO2: true,
        systolic: true,
        stress: true,
        mood: true,
        vo2max: true,
        fatigue: true,
        bodyFat: true,
        respiration: true,
        skinTemp: true
      }
    }),
    prisma.dailyMetric.findMany({
      where: {
        userId,
        date: {
          gte: startDate,
          lte: endDate
        }
      },
      orderBy: { date: 'asc' },
      select: {
        date: true,
        hrv: true,
        restingHr: true,
        hoursSlept: true,
        sleepScore: true,
        recoveryScore: true,
        spO2: true
      }
    })
  ])

  const dailyMetrics = await withoutClearedMetrics(userId, storedMetrics)

  const [wellness, movedMeasurements] = await Promise.all([
    applyMeasurementCorrections(userId, storedWellness),
    getMeasurementsOnOtherDays([userId], { startDate, endDate })
  ])

  // Merge data by date, preferring wellness over dailyMetrics
  const dataByDate = new Map()

  // Add daily metrics first
  for (const d of dailyMetrics) {
    const dateKey = d.date.toISOString().split('T')[0]
    dataByDate.set(dateKey, {
      date: dateKey,
      hrv: d.hrv,
      restingHr: d.restingHr,
      hoursSlept: toSleepHours(d.hoursSlept, null),
      sleepScore: d.sleepScore,
      recoveryScore: d.recoveryScore,
      spO2: d.spO2
    })
  }

  const isSmall = (readiness: number | null) => readiness != null && readiness <= 10
  const hasSmallReadiness = wellness.some((w) => isSmall(w.readiness))
  const rowsNeedingHistory = wellness.filter((w: any) => isSmall(w.readiness))
  const [readinessScale, readinessHistories] = hasSmallReadiness
    ? await Promise.all([
        getReadinessScale(userId),
        rowsNeedingHistory.length > 0
          ? getReadinessHistories(rowsNeedingHistory)
          : Promise.resolve(new Map<string, unknown>())
      ])
    : [null, new Map<string, unknown>()]

  const sleepHistories = await getSleepHistories(wellness)

  // Override with wellness data where available
  for (const w of wellness as any[]) {
    const dateKey = w.date.toISOString().split('T')[0]
    const existing = dataByDate.get(dateKey) || { date: dateKey }
    dataByDate.set(dateKey, {
      date: dateKey,
      hrv: w.hrv ?? existing.hrv,
      restingHr: w.restingHr ?? existing.restingHr,
      hoursSlept:
        recordedSleepHours({ ...w, history: sleepHistories.get(w.id) }) ?? existing.hoursSlept,
      sleepScore: w.sleepScore ?? existing.sleepScore,
      recoveryScore: w.recoveryScore ?? existing.recoveryScore,
      readiness: w.readiness ?? existing.readiness,
      ...(isSmall(w.readiness)
        ? {
            readinessOutOf: readinessOutOf(w.readiness!, {
              ...w,
              history: readinessHistories.get(w.id),
              readinessScale
            })
          }
        : {}),
      // Older records hold 0 for "no weight".
      weight: w.weight === 0 ? null : w.weight,
      spO2: w.spO2 ?? existing.spO2,
      systolic: w.systolic,
      stress: w.stress,
      mood: w.mood,
      vo2max: w.vo2max,
      fatigue: w.fatigue,
      bodyFat: w.bodyFat,
      respiration: w.respiration,
      skinTemp: w.skinTemp
    })
  }

  for (const { date, weight, bodyFat } of movedMeasurements) {
    const dateKey = date.toISOString().slice(0, 10)
    dataByDate.set(dateKey, {
      ...dataByDate.get(dateKey),
      date: dateKey,
      ...(weight !== null && { weight }),
      ...(bodyFat !== null && { bodyFat })
    })
  }

  // Convert map to array and sort by date
  return Array.from(dataByDate.values()).sort((a, b) => a.date.localeCompare(b.date))
})

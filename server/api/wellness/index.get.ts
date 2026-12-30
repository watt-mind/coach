import { getSleepHistories } from '../../utils/recorded-sleep'
import { recordedSleepHours } from '../../utils/wellness-edits'
import { getUserLocalDate } from '../../utils/date'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { readinessOutOf } from '../../../shared/readiness'
import { getReadinessHistories, getReadinessScale } from '../../utils/readiness-scale'
import {
  applyMeasurementCorrections,
  getMeasurementsOnOtherDays
} from '../../utils/services/bodyMeasurementService'
import { wellnessRepository } from '../../utils/repositories/wellnessRepository'

/** Default lookback when startDate/endDate are omitted (preserves prior API behavior). */
const DEFAULT_RANGE_DAYS = 90
/**
 * Upper bound for custom ranges. Must cover Fitness "All Time" (3650 days)
 * and YTD without silent truncation.
 */
const MAX_RANGE_DAYS = 3660
const MS_PER_DAY = 24 * 60 * 60 * 1000

function parseOptionalDate(value: unknown, field: 'startDate' | 'endDate'): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw createError({
      statusCode: 400,
      message: `Invalid ${field}`
    })
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    throw createError({
      statusCode: 400,
      message: `Invalid ${field}`
    })
  }
  return date
}

function resolveWellnessDateRange(
  query: Record<string, unknown>,
  timezone: string
): {
  startDate: Date
  endDate: Date
} {
  const startDate = parseOptionalDate(query.startDate, 'startDate')
  const endDate = parseOptionalDate(query.endDate, 'endDate')

  // The whole history, however long: the range limit is for dates the client picks
  if (query.allTime === 'true') {
    return { startDate: new Date(0), endDate: endDate ?? getUserLocalDate(timezone) }
  }

  if ((startDate && !endDate) || (!startDate && endDate)) {
    throw createError({
      statusCode: 400,
      message: 'Both startDate and endDate are required when specifying a custom range'
    })
  }

  if (!startDate && !endDate) {
    const defaultEnd = getUserLocalDate(timezone)
    const defaultStart = new Date(defaultEnd)
    defaultStart.setUTCDate(defaultStart.getUTCDate() - DEFAULT_RANGE_DAYS)
    return { startDate: defaultStart, endDate: defaultEnd }
  }

  // Both are defined after the checks above
  const rangeStart = startDate as Date
  const rangeEnd = endDate as Date

  if (rangeStart > rangeEnd) {
    throw createError({
      statusCode: 400,
      message: 'startDate must be on or before endDate'
    })
  }

  const rangeMs = rangeEnd.getTime() - rangeStart.getTime()
  if (rangeMs > MAX_RANGE_DAYS * MS_PER_DAY) {
    throw createError({
      statusCode: 400,
      message: `Date range cannot exceed ${MAX_RANGE_DAYS} days`
    })
  }

  return { startDate: rangeStart, endDate: rangeEnd }
}

defineRouteMeta({
  openAPI: {
    tags: ['Wellness'],
    summary: 'List wellness data',
    description:
      'Returns wellness data for the authenticated user. Accepts optional startDate and endDate query parameters; defaults to the last 90 days when omitted.',
    security: [{ bearerAuth: [] }],
    inputSchema: [
      {
        name: 'compact',
        in: 'query',
        schema: { type: 'boolean', default: false },
        description:
          'Return the reduced fields used by the web view. Weights that were moved to a day without a record are included with a null id.'
      },
      {
        name: 'allTime',
        in: 'query',
        required: false,
        schema: { type: 'boolean', default: false },
        description: 'Return the whole history up to endDate (default today). Ignores startDate.'
      },
      {
        name: 'startDate',
        in: 'query',
        required: false,
        schema: { type: 'string', format: 'date-time' },
        description: 'Range start (inclusive). Must be provided with endDate.'
      },
      {
        name: 'endDate',
        in: 'query',
        required: false,
        schema: { type: 'string', format: 'date-time' },
        description: 'Range end (inclusive). Must be provided with startDate.'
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
                  id: { type: 'string' },
                  date: { type: 'string', format: 'date-time' },
                  hrv: { type: 'number', nullable: true },
                  restingHr: { type: 'integer', nullable: true },
                  sleepScore: { type: 'integer', nullable: true },
                  readiness: { type: 'integer', nullable: true },
                  recoveryScore: { type: 'integer', nullable: true },
                  weight: { type: 'number', nullable: true },
                  systolic: { type: 'integer', nullable: true },
                  diastolic: { type: 'integer', nullable: true }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid date range' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:read'])
  const query = getQuery(event) as Record<string, unknown>
  const { startDate, endDate } = resolveWellnessDateRange(query, user.timezone || 'UTC')

  try {
    const userId = user.id

    const compact = query.compact === 'true'
    const stored = await wellnessRepository.getForUser(userId, {
      startDate,
      endDate,
      orderBy: { date: 'desc' },
      select: compact
        ? {
            id: true,
            date: true,
            hrv: true,
            restingHr: true,
            sleepSecs: true,
            sleepHours: true,
            sleepScore: true,
            readiness: true,
            recoveryScore: true,
            spO2: true,
            weight: true,
            systolic: true,
            diastolic: true,
            mood: true,
            lastSource: true,
            injury: true,
            ctl: true,
            atl: true
          }
        : {
            id: true,
            userId: true,
            date: true,
            hrv: true,
            hrvSdnn: true,
            restingHr: true,
            avgSleepingHr: true,
            sleepSecs: true,
            sleepHours: true,
            sleepScore: true,
            sleepQuality: true,
            sleepDeepSecs: true,
            sleepRemSecs: true,
            sleepLightSecs: true,
            sleepAwakeSecs: true,
            readiness: true,
            recoveryScore: true,
            soreness: true,
            fatigue: true,
            stress: true,
            mood: true,
            motivation: true,
            weight: true,
            spO2: true,
            ctl: true,
            atl: true,
            tsb: true,
            comments: true,
            customMetrics: true,
            abdomen: true,
            bloodGlucose: true,
            bodyFat: true,
            diastolic: true,
            hydration: true,
            hydrationVolume: true,
            injury: true,
            lactate: true,
            menstrualPhase: true,
            respiration: true,
            skinTemp: true,
            systolic: true,
            vo2max: true,
            restingCaloriesBurned: true,
            activeCaloriesBurned: true,
            totalCaloriesBurned: true,
            steps: true,
            distanceMeters: true,
            exerciseMinutes: true,
            floors: true,
            aiAnalysisStatus: true,
            aiAnalyzedAt: true,
            lastSource: true,
            createdAt: true,
            updatedAt: true
          }
    })

    const wellness = await applyMeasurementCorrections(userId, stored)
    const wellnessIds = wellness.map((w) => w.id)
    const rowsNeedingHistory = wellness.filter((w: any) => w.readiness != null && w.readiness <= 10)
    const [llmUsages, readinessScale, readinessHistories, sleepHistories] = await Promise.all([
      !compact && wellnessIds.length > 0
        ? prisma.llmUsage.findMany({
            where: {
              entityId: { in: wellnessIds },
              entityType: 'Wellness',
              success: true
            },
            // The map below keeps the last row of an entry, so the newest one.
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              entityId: true,
              feedback: true,
              feedbackText: true
            }
          })
        : Promise.resolve([]),
      getReadinessScale(userId),
      rowsNeedingHistory.length > 0
        ? getReadinessHistories(rowsNeedingHistory)
        : Promise.resolve(new Map<string, unknown>()),
      getSleepHistories(wellness)
    ])

    const usageMap = new Map(llmUsages.map((u) => [u.entityId, u]))

    const days = wellness.map((w: any) => {
      const usage = usageMap.get(w.id)
      const isSmallReadiness = w.readiness != null && w.readiness <= 10
      return {
        ...w,
        sleepHours: recordedSleepHours({ ...w, history: sleepHistories.get(w.id) }),
        readinessScale,
        ...(isSmallReadiness
          ? {
              readinessOutOf: readinessOutOf(w.readiness, {
                ...w,
                history: readinessHistories.get(w.id),
                readinessScale
              })
            }
          : {}),
        llmUsageId: usage?.id,
        feedback: usage?.feedback,
        feedbackText: usage?.feedbackText
      }
    })
    if (!compact) return days

    // For the weight chart only: there is no record that could be opened or edited.
    const moved = await getMeasurementsOnOtherDays([userId], { startDate, endDate })
    const weights = moved.flatMap(({ date, weight }) =>
      weight === null ? [] : [{ id: null, date, weight, readinessScale }]
    )
    if (weights.length === 0) return days
    return [...days, ...weights].sort((a, b) => b.date.getTime() - a.date.getTime())
  } catch (error: any) {
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch wellness data'
    })
  }
})

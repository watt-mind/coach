import { calendarDaysBetween } from '../../../shared/event-dates'
import {
  getStressScore,
  getStressScoreUnit,
  getTssLoad,
  summarizeTss,
  WORKOUT_LOAD_SELECT
} from '../../../shared/training-load'
import { defineEventHandler, getQuery, createError } from 'h3'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { requireAuth } from '../../utils/auth-guard'
import {
  getEndOfDayUTC,
  getTimestampDateKey,
  getUserTimezone,
  getStartOfYearUTC,
  getStartOfDaysAgoUTC
} from '../../utils/date'
import { parseTagQueryParam } from '../../utils/workout-tags'
import { sportTypeFilter } from '../../../shared/sport-family'

defineRouteMeta({
  openAPI: {
    tags: ['Activity'],
    summary: 'Get activity highlights',
    description: 'Returns aggregated activity statistics and workload ratios (ACWR).',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        schema: { type: ['integer', 'string'], default: 30 }
      },
      {
        name: 'sport',
        in: 'query',
        schema: { type: 'string' }
      },
      {
        name: 'tags',
        in: 'query',
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                period: {
                  type: 'object',
                  properties: {
                    days: { type: 'integer' },
                    totalDuration: { type: 'integer' },
                    totalDistance: { type: 'number' },
                    totalTSS: { type: 'number' },
                    workoutCount: { type: 'integer' },
                    avgTSS: { type: 'number' }
                  }
                },
                load: {
                  type: 'object',
                  properties: {
                    acuteLoad: { type: 'number' },
                    chronicLoad: { type: 'number' },
                    workloadRatio: { type: 'number' },
                    hasEnoughHistory: { type: 'boolean' }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:read'])
  const userId = user.id
  const query = getQuery(event)
  const sport = query.sport === 'all' ? undefined : (query.sport as string)
  const tags = parseTagQueryParam(query.tags)

  const now = new Date()
  let startDate: Date
  let days: number

  const timezone = await getUserTimezone(userId)

  const allTime = query.days === '3650' || query.days === 'ALL'

  const today = getTimestampDateKey(now, timezone)
  if (allTime) {
    startDate = new Date(0)
    days = 0
  } else if (query.days === 'YTD') {
    startDate = getStartOfYearUTC(timezone)
    days = calendarDaysBetween(getTimestampDateKey(startDate, timezone), today) + 1
  } else {
    days = Number(query.days) || 30
    startDate = getStartOfDaysAgoUTC(timezone, days - 1)
  }

  // Calendar days of the athlete with today as one of them: 7 against 42
  const acuteStartDate = getStartOfDaysAgoUTC(timezone, 6)
  const chronicStartDate = getStartOfDaysAgoUTC(timezone, 41)
  // Local midnights, as a clock change makes a week an hour longer or shorter
  const weekStarts = [41, 34, 27, 20, 13, 6].map((daysAgo) =>
    getStartOfDaysAgoUTC(timezone, daysAgo)
  )
  const unionStartDate = startDate < chronicStartDate ? startDate : chronicStartDate

  // Single lean query covering period, acute (7d), and chronic (42d) windows.
  const unionWorkouts = await workoutRepository.getForUser(userId, {
    startDate: allTime ? undefined : unionStartDate,
    // A workout entered without a time sits at noon of its day, also before noon.
    endDate: getEndOfDayUTC(timezone, now),
    tags,
    includeDuplicates: false,
    where: sportTypeFilter(sport),
    select: {
      date: true,
      durationSec: true,
      distanceMeters: true,
      ...WORKOUT_LOAD_SELECT
    }
  })

  let totalDuration = 0
  let totalDistance = 0
  const periodWorkouts: typeof unionWorkouts = []
  let workoutCount = 0
  const recordedWeeks = new Set<number>()
  let acuteStressSum = 0
  let chronicStressSum = 0

  for (const w of unionWorkouts) {
    const workoutDate = w.date instanceof Date ? w.date : new Date(w.date)
    const stress = getStressScore(w)

    if (workoutDate >= startDate) {
      workoutCount += 1
      totalDuration += w.durationSec || 0
      totalDistance += w.distanceMeters || 0
      periodWorkouts.push(w)
    }
    if (workoutDate >= acuteStartDate) {
      acuteStressSum += stress
    }
    if (workoutDate >= chronicStartDate) {
      chronicStressSum += stress
      recordedWeeks.add(weekStarts.filter((start) => workoutDate >= start).length)
    }
  }

  if (allTime && unionWorkouts.length > 0) {
    const first = Math.min(...unionWorkouts.map((w) => new Date(w.date).getTime()))
    days = calendarDaysBetween(getTimestampDateKey(new Date(first), timezone), today) + 1
  }

  // The average is over the workouts whose load is known
  const { total: totalTSS, measured } = summarizeTss(periodWorkouts)

  const acuteLoad = acuteStressSum / 7
  const chronicLoad = chronicStressSum / 42
  // The ratio compares a week with six; below four recorded weeks it only shows the start.
  const hasEnoughHistory = recordedWeeks.size >= 4

  const workloadRatio = chronicLoad > 0 ? acuteLoad / chronicLoad : 0

  return {
    period: {
      days,
      totalDuration,
      totalDistance,
      totalTSS,
      workoutCount,
      avgTSS: measured > 0 ? totalTSS / measured : 0
    },
    load: {
      acuteLoad,
      chronicLoad,
      workloadRatio,
      hasEnoughHistory
    }
  }
})

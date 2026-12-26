import { getStressScore } from '../../../shared/training-load'
import { defineEventHandler, getQuery, createError } from 'h3'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { getServerSession } from '../../utils/session'
import { subDays } from 'date-fns'
import { wellnessRepository } from '../../utils/repositories/wellnessRepository'
import {
  getEndOfDayUTC,
  getStartOfYearUTC,
  getTimestampDateKey,
  getUserLocalDate,
  getUserTimezone
} from '../../utils/date'
import { parseTagQueryParam } from '../../utils/workout-tags'

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Get readiness correlation',
    description: 'Returns data points correlating recovery scores with workout performance (TSS).',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        schema: { type: ['integer', 'string'], default: 30 }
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
                points: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      x: { type: 'number', description: 'Recovery Score' },
                      y: { type: 'number', description: 'Performance (TSS)' },
                      date: { type: 'string', format: 'date-time' },
                      type: { type: 'string' },
                      title: { type: 'string' }
                    }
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
  const session = await getServerSession(event)
  const user = session?.user as any

  if (!user?.id) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  const userId = user.id
  const query = getQuery(event)
  const tags = parseTagQueryParam(query.tags)

  const now = new Date()
  const timezone = await getUserTimezone(userId)
  let startDate: Date

  if (query.days === 'YTD') {
    startDate = getStartOfYearUTC(timezone)
  } else {
    const days = Number(query.days) || 30
    startDate = subDays(now, days)
  }

  // Fetch lean workout load fields and wellness recovery in parallel.
  const [workouts, wellness] = await Promise.all([
    workoutRepository.getForUser(userId, {
      startDate,
      // A workout entered without a time sits at noon of its day, also before noon.
      endDate: getEndOfDayUTC(timezone, now),
      tags,
      includeDuplicates: false,
      select: {
        date: true,
        tss: true,
        trainingLoad: true,
        hrLoad: true,
        trimp: true,
        type: true,
        title: true
      }
    }),
    wellnessRepository.getForUser(userId, {
      startDate: getUserLocalDate(timezone, startDate),
      endDate: getUserLocalDate(timezone, now),
      select: { date: true, recoveryScore: true, sleepScore: true }
    })
  ])
  const wellnessByDate = new Map(wellness.map((day) => [day.date.toISOString().slice(0, 10), day]))

  // 3. Correlate Data
  // We want to see if High Recovery leads to High Performance (e.g. TSS or Intensity)
  // or simply plot them together scatter style

  const points = []

  for (const workout of workouts) {
    // Find recovery for the athlete's local day of the workout
    const metric = wellnessByDate.get(getTimestampDateKey(workout.date, timezone))

    // We prioritize recoveryScore (Whoop style 0-100)
    // If not available, maybe HRV or Sleep Score
    const recovery = metric?.recoveryScore ?? metric?.sleepScore ?? null

    const load = getStressScore(workout)
    if (recovery !== null && load) {
      points.push({
        x: recovery, // Recovery Score (0-100)
        y: load, // Performance (TSS) - could also be IF or Power
        date: workout.date,
        type: workout.type,
        title: workout.title
      })
    }
  }

  return {
    points
  }
})

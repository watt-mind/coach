import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { defineEventHandler, createError, getQuery } from 'h3'
import {
  getUserTimezone,
  getUserLocalDate,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  getTimestampDateKey,
  formatDateUTC,
  parseWorkoutInstant
} from '../../utils/date'
import { parseTagQueryParam } from '../../utils/workout-tags'
import { sportTypeFilter } from '../../../shared/sport-family'
import { isAllTime } from '../../../shared/all-time'

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Get workout trends',
    description: 'Returns daily workout scores and trends for a specified period.',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        description:
          "Number of days including today, 'YTD', or 'all' (also 3650) for the whole history.",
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
                workouts: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      date: { type: 'string', format: 'date-time' },
                      overallScore: { type: 'integer' },
                      technicalScore: { type: 'integer' },
                      effortScore: { type: 'integer' },
                      pacingScore: { type: 'integer' },
                      executionScore: { type: 'integer' },
                      isGhost: { type: 'boolean' }
                    }
                  }
                },
                summary: {
                  type: 'object',
                  properties: {
                    total: { type: 'integer' },
                    avgOverall: { type: 'number' },
                    avgTechnical: { type: 'number' },
                    avgEffort: { type: 'number' },
                    avgPacing: { type: 'number' },
                    avgExecution: { type: 'number' }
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

const DAY_MS = 86_400_000
/** For the whole history: a longer break between two workouts is left out of the chart. */
const MAX_EMPTY_DAYS = 366

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const query = getQuery(event)
  const sport = query.sport === 'all' ? undefined : (query.sport as string)
  const tags = parseTagQueryParam(query.tags)

  const sessionUser = session.user as { id?: string; email?: string; timezone?: string | null }
  let userId = sessionUser.id
  let timezone = sessionUser.timezone ?? undefined

  if (!userId) {
    const user = await prisma.user.findUnique({
      where: { email: session.user.email },
      select: { id: true, timezone: true }
    })

    if (!user) {
      throw createError({
        statusCode: 404,
        message: 'User not found'
      })
    }

    userId = user.id
    timezone = user.timezone ?? undefined
  }

  timezone = timezone || (await getUserTimezone(userId))
  const endDate = getUserLocalDate(timezone)
  const firstDay = getUserLocalDate(timezone)

  const allTime = isAllTime(query.days)

  if (allTime) {
    // Back to the first workout of the choice, however old
    const [oldest] = await workoutRepository.getForUser(userId, {
      endDate: getEndOfLocalDateUTC(timezone, formatDateUTC(endDate)),
      tags,
      where: sportTypeFilter(sport),
      orderBy: { date: 'asc' },
      limit: 1,
      select: { date: true }
    })
    if (oldest) firstDay.setTime(Date.parse(getTimestampDateKey(oldest.date, timezone)))
  } else if (query.days === 'YTD') {
    firstDay.setUTCMonth(0, 1)
  } else {
    const daysRequested = parseInt(query.days as string) || 30
    // Today is one of the requested days
    firstDay.setUTCDate(firstDay.getUTCDate() - (daysRequested - 1))
  }

  const workouts = await workoutRepository.getForUser(userId, {
    startDate: getStartOfLocalDateUTC(timezone, formatDateUTC(firstDay)),
    endDate: getEndOfLocalDateUTC(timezone, formatDateUTC(endDate)),
    tags,
    where: sportTypeFilter(sport),
    orderBy: { date: 'asc' },
    select: {
      id: true,
      date: true,
      overallScore: true,
      technicalScore: true,
      effortScore: true,
      pacingScore: true,
      executionScore: true
    }
  })

  // Fill in missing days for smoother trends
  const filledWorkouts = []
  const workoutsByDay = new Map<string, typeof workouts>()
  for (const workout of workouts) {
    const key = getTimestampDateKey(workout.date, timezone)
    workoutsByDay.set(key, [...(workoutsByDay.get(key) || []), workout])
  }
  // The athlete's calendar days, as keys
  const allDays: string[] = []
  let dayIndex = 0
  const laterWorkoutDays = [...workoutsByDay.keys()]
  for (const day = new Date(firstDay); day <= endDate; day.setUTCDate(day.getUTCDate() + 1)) {
    const key = formatDateUTC(day)
    allDays.push(key)
    if (!allTime || key !== laterWorkoutDays[dayIndex]) continue

    // A single import with a wrong date, such as 1970, would add many thousands of empty days
    dayIndex++
    const next = Date.parse(laterWorkoutDays[dayIndex] ?? formatDateUTC(endDate))
    if (next - day.getTime() > MAX_EMPTY_DAYS * DAY_MS) day.setTime(next - DAY_MS)
  }

  const noScores = {
    overallScore: null,
    technicalScore: null,
    effortScore: null,
    pacingScore: null,
    executionScore: null
  }

  for (const day of allDays) {
    const workoutsOnDay = workoutsByDay.get(day) || []

    for (const workout of workoutsOnDay) {
      // A missing score stays missing: it was not analyzed, or was cleared to be redone.
      // Only these fields, to avoid circular refs or massive payloads (Fixes COACH-WATTS-6)
      filledWorkouts.push({
        id: workout.id,
        date: workout.date,
        overallScore: workout.overallScore,
        technicalScore: workout.technicalScore,
        effortScore: workout.effortScore,
        pacingScore: workout.pacingScore,
        executionScore: workout.executionScore,
        isGhost: false
      })
    }

    if (workoutsOnDay.length === 0) {
      // A day without a workout still has its place on the time axis
      filledWorkouts.push({
        // Noon of that day, so the chart labels it with the same date
        date: parseWorkoutInstant(day, timezone),
        ...noScores,
        isGhost: true // Flag to identify synthesized data
      })
    }
  }

  const getAverage = (key: string) => {
    const workoutsWithScore = workouts.filter((w: any) => typeof w[key] === 'number')
    if (workoutsWithScore.length === 0) return null
    return (
      workoutsWithScore.reduce((sum: number, w: any) => sum + (w[key] || 0), 0) /
      workoutsWithScore.length
    )
  }

  return {
    workouts: filledWorkouts,
    summary: {
      total: workouts.length,
      avgOverall: getAverage('overallScore'),
      avgTechnical: getAverage('technicalScore'),
      avgEffort: getAverage('effortScore'),
      avgPacing: getAverage('pacingScore'),
      avgExecution: getAverage('executionScore')
    }
  }
})

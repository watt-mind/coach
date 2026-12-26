import { sportTypeFilter } from '../../../../shared/sport-family'
import { WORKOUT_LOAD_SELECT } from '../../../../shared/training-load'
import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { coachingRepository } from '../../../utils/repositories/coachingRepository'
import { prisma } from '../../../utils/db'
import {
  getEndOfLocalDateUTC,
  getStartOfLocalDateUTC,
  getUserTimezone,
  isValidCalendarDate
} from '../../../utils/date'

const calendarDate = z.string().refine(isValidCalendarDate, 'Expected a YYYY-MM-DD date')

const schema = z.object({
  search: z.string().optional(),
  athleteIds: z.array(z.string()).optional(),
  type: z.string().optional(),
  source: z.string().optional(),
  startDate: calendarDate.optional(),
  endDate: calendarDate.optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)
  const result = schema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid workout browser filters',
      data: result.error.issues
    })
  }

  const filters = result.data
  const timezone = filters.startDate || filters.endDate ? await getUserTimezone(user.id) : 'UTC'
  // A coach acting as an athlete doesn't see the people this athlete coaches.
  const accessibleAthletes = event.context?.session?.user?.isCoaching
    ? []
    : await coachingRepository.getAthleteNamesForCoach(user.id).catch(() => [])
  const accessibleUserIds = Array.from(
    new Set([user.id, ...accessibleAthletes.map((athlete: any) => athlete.id)])
  )

  const selectedAthleteIds =
    filters.athleteIds && filters.athleteIds.length > 0
      ? filters.athleteIds.filter((athleteId) => accessibleUserIds.includes(athleteId))
      : accessibleUserIds

  const search = filters.search?.trim()

  const workouts = await prisma.workout.findMany({
    where: {
      userId: { in: selectedAthleteIds },
      isDuplicate: false,
      ...sportTypeFilter(filters.type),
      ...(filters.source ? { source: filters.source } : {}),
      ...(filters.startDate || filters.endDate
        ? {
            date: {
              ...(filters.startDate
                ? { gte: getStartOfLocalDateUTC(timezone, filters.startDate) }
                : {}),
              ...(filters.endDate ? { lte: getEndOfLocalDateUTC(timezone, filters.endDate) } : {})
            }
          }
        : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { type: { contains: search, mode: 'insensitive' } },
              { user: { name: { contains: search, mode: 'insensitive' } } },
              { user: { email: { contains: search, mode: 'insensitive' } } }
            ]
          }
        : {})
    },
    orderBy: { date: 'desc' },
    take: filters.limit || 80,
    select: {
      id: true,
      userId: true,
      date: true,
      title: true,
      type: true,
      source: true,
      durationSec: true,
      distanceMeters: true,
      averageWatts: true,
      normalizedPower: true,
      averageHr: true,
      ...WORKOUT_LOAD_SELECT,
      user: {
        select: {
          id: true,
          name: true,
          image: true
        }
      }
    }
  })

  return {
    athletes: [
      {
        id: user.id,
        name: 'My Data',
        image: null,
        isSelf: true
      },
      ...accessibleAthletes.map((athlete: any) => ({
        id: athlete.id,
        name: athlete.name,
        image: athlete.image,
        isSelf: athlete.id === user.id
      }))
    ],
    workouts
  }
})

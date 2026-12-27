import {
  selectableSports,
  selectedSportTypes,
  sportTypeFilter
} from '../../../../shared/sport-family'
import { WORKOUT_LOAD_SELECT, withTssOrigin } from '../../../../shared/training-load'
import type { Prisma } from '@prisma/client'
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

  // Everything but the sport and source, whose choices come from the whole matching history
  const where: Prisma.WorkoutWhereInput = {
    userId: { in: selectedAthleteIds },
    isDuplicate: false,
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
  }

  const [workouts, groups] = await Promise.all([
    prisma.workout.findMany({
      where: {
        ...where,
        ...sportTypeFilter(filters.type),
        ...(filters.source ? { source: filters.source } : {})
      },
      orderBy: { date: 'desc' },
      take: filters.limit || 80,
      select: {
        id: true,
        userId: true,
        date: true,
        title: true,
        type: true,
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
    }),
    prisma.workout.groupBy({
      by: ['type', 'source'],
      where,
      _count: { _all: true },
      _max: { date: true }
    })
  ])

  const chosenTypes = filters.type ? selectedSportTypes(filters.type) : []
  const matchesType = (group: (typeof groups)[number]) =>
    !filters.type || chosenTypes.includes(group.type ?? '')
  const matchesSource = (group: (typeof groups)[number]) =>
    !filters.source || group.source === filters.source
  const newestFirst = [...groups].sort(
    (a, b) => (b._max.date?.getTime() ?? 0) - (a._max.date?.getTime() ?? 0)
  )
  // The chosen value stays a choice, also when nothing matches it any more
  const choices = (chosen: string | undefined, values: Array<string | null>) =>
    Array.from(new Set([...values, chosen].filter((value): value is string => Boolean(value))))

  return {
    total: groups
      .filter((group) => matchesType(group) && matchesSource(group))
      .reduce((sum, group) => sum + group._count._all, 0),
    types: choices(
      filters.type,
      selectableSports(newestFirst.filter(matchesSource).flatMap((group) => group.type ?? []))
    ),
    sources: choices(
      filters.source,
      newestFirst.filter(matchesType).map((group) => group.source)
    ),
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
    workouts: workouts.map((workout) => ({ ...withTssOrigin(workout), source: workout.source }))
  }
})

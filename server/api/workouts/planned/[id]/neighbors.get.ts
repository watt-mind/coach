import type { Prisma } from '@prisma/client'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  const userId = session?.user?.id

  if (!userId) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const workout = await prisma.plannedWorkout.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      date: true
    }
  })

  if (!workout || workout.userId !== userId) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  const select = {
    id: true,
    title: true,
    date: true,
    type: true
  } as const

  const scheduled: Prisma.PlannedWorkoutWhereInput = {
    userId,
    // Saved plan templates store their workouts with placeholder dates in January 1970
    OR: [{ trainingWeekId: null }, { trainingWeek: { block: { plan: { isTemplate: false } } } }]
  }

  // The order of the calendar: a session without a start time comes last on its day.
  const sameDay = await prisma.plannedWorkout.findMany({
    where: { ...scheduled, date: workout.date },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    select
  })
  const position = sameDay.findIndex((other) => other.id === workout.id)
  // The workout of a template has no neighbors on the calendar.
  if (position === -1) return { previous: null, next: null }

  const [previous, next] = await Promise.all([
    sameDay[position - 1] ??
      prisma.plannedWorkout.findFirst({
        where: { ...scheduled, date: { lt: workout.date } },
        orderBy: [{ date: 'desc' }, { startTime: 'desc' }, { id: 'desc' }],
        select
      }),
    sameDay[position + 1] ??
      prisma.plannedWorkout.findFirst({
        where: { ...scheduled, date: { gt: workout.date } },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }, { id: 'asc' }],
        select
      })
  ])

  return { previous, next }
})

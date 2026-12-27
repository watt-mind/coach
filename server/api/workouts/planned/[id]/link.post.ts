import { z } from 'zod'
import { prisma } from '../../../../utils/db'
import { plannedWorkoutRepository } from '../../../../utils/repositories/plannedWorkoutRepository'
import { getServerSession } from '../../../../utils/session'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const workoutId = getRouterParam(event, 'id')
  const body = await readBody(event)
  const { trainingWeekId } = body

  if (!workoutId || !trainingWeekId) {
    throw createError({ statusCode: 400, message: 'Missing parameters' })
  }

  // Verify ownership
  const workout = await prisma.plannedWorkout.findUnique({
    where: { id: workoutId }
  })

  if (!workout || workout.userId !== (session.user as any).id) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  const week = await plannedWorkoutRepository.assertTrainingWeekOwned(
    workout.userId,
    trainingWeekId
  )
  const dayKey = (date: Date) => date.toISOString().slice(0, 10)
  const day = dayKey(workout.date)
  if (day < dayKey(week.startDate) || day > dayKey(week.endDate)) {
    throw createError({
      statusCode: 400,
      message: 'The workout does not fall within that training week'
    })
  }

  // Update
  await prisma.plannedWorkout.update({
    where: { id: workoutId },
    data: { trainingWeekId }
  })

  return { success: true }
})

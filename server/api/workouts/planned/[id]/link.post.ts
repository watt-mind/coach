import { z } from 'zod'
import { prisma } from '../../../../utils/db'
import { plannedWorkoutRepository } from '../../../../utils/repositories/plannedWorkoutRepository'
import { getServerSession } from '../../../../utils/session'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../../utils/user-lock'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const workoutId = getRouterParam(event, 'id')
  const body = (await readBody(event)) ?? {}
  const { trainingWeekId } = body

  if (!workoutId || !trainingWeekId) {
    throw createError({ statusCode: 400, message: 'Missing parameters' })
  }

  const userId = (session.user as any).id
  await prisma.$transaction(async (tx) => {
    // A move of the workout or of the week waits, so that the days compared here are the saved ones.
    await lockUser(tx, userId)
    const workout = await tx.plannedWorkout.findUnique({ where: { id: workoutId } })
    if (!workout || workout.userId !== userId) {
      throw createError({ statusCode: 404, message: 'Workout not found' })
    }

    const week = await plannedWorkoutRepository.assertTrainingWeekOwned(userId, trainingWeekId, tx)
    const dayKey = (date: Date) => date.toISOString().slice(0, 10)
    const day = dayKey(workout.date)
    if (day < dayKey(week.startDate) || day > dayKey(week.endDate)) {
      throw createError({
        statusCode: 400,
        message: 'The workout does not fall within that training week'
      })
    }

    await tx.plannedWorkout.update({ where: { id: workoutId }, data: { trainingWeekId } })
  }, USER_LOCK_TRANSACTION)

  return { success: true }
})

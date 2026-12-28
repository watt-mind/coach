import { prisma } from '../../../../utils/db'
import { athleteTakeoverFields } from '../../../../utils/planned-workout-takeover'
import { PUBLISHED_EVENT_TARGETS } from '../../../../utils/published-event'
import { getServerSession } from '../../../../utils/session'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../../utils/user-lock'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const workoutId = getRouterParam(event, 'id')

  if (!workoutId) {
    throw createError({ statusCode: 400, message: 'Missing workout ID' })
  }

  const userId = (session.user as any).id
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    const workout = await tx.plannedWorkout.findFirst({
      where: { id: workoutId, userId },
      include: { publishTargets: PUBLISHED_EVENT_TARGETS }
    })
    if (!workout) throw createError({ statusCode: 404, message: 'Workout not found' })

    // It is the athlete's own from here on: recalculating the week would delete a generated one.
    await tx.plannedWorkout.update({
      where: { id: workoutId },
      data: { trainingWeek: { disconnect: true }, ...athleteTakeoverFields(workout) }
    })
  }, USER_LOCK_TRANSACTION)

  return { success: true }
})

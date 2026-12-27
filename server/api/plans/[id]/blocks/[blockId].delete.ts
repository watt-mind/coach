import { clearDaysTakenOver } from '../../../../utils/plans/replaced-plans'
import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { getUserLocalDate, getUserTimezone } from '../../../../utils/date'
import {
  findPlanWorkoutIds,
  relinkPlanWorkouts,
  shiftPlanDates,
  trackPlanFueling
} from '../../../../utils/plan-logic'
import {
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts,
  removeGeneratedPlannedWorkouts
} from '../../../../utils/planned-workout-service'
import { trainingBlockRepository } from '../../../../utils/repositories/trainingBlockRepository'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../../utils/user-lock'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])

  const planId = getRouterParam(event, 'id')
  const blockId = getRouterParam(event, 'blockId')

  const existingBlock = await trainingBlockRepository.getById(blockId!, {
    include: {
      plan: { select: { userId: true } }
    }
  })

  if (
    !existingBlock ||
    existingBlock.trainingPlanId !== planId ||
    (existingBlock.plan as any).userId !== user.id
  ) {
    throw createError({ statusCode: 404, message: 'Block not found' })
  }

  const today = getUserLocalDate(await getUserTimezone(user.id))

  let movedPublishedIds: string[] = []
  let queuedRemovals = 0
  const leftOut: string[] = []
  const refreshFueling = await trackPlanFueling(user.id, planId!, today)
  const result = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id)
    // Lock the plan first, as insert and resize do, so overlapping edits are counted and can't deadlock
    await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${planId} FOR UPDATE`

    const block = await trainingBlockRepository.getById(
      blockId!,
      { include: { weeks: { select: { id: true } } } },
      tx
    )
    if (!block) throw createError({ statusCode: 404, message: 'Block not found' })

    const deltaDays = -block.durationWeeks * 7

    const linkedIds = await findPlanWorkoutIds(tx, planId!)

    // 1. Delete AI workouts in this block; past, completed and USER ones are only unlinked
    queuedRemovals = await removeGeneratedPlannedWorkouts(
      tx,
      user.id,
      block.weeks.map((w) => w.id),
      today
    )

    // 2. Shift subsequent blocks backward
    const movedIds = await shiftPlanDates(planId!, block.order, deltaDays, today, tx, leftOut)
    movedPublishedIds = await markMovedPlannedWorkouts(tx, user.id, {
      id: { in: movedIds }
    })

    // 3. Decrement order for subsequent blocks
    await trainingBlockRepository.updateMany(
      {
        trainingPlanId: planId,
        order: { gt: block.order }
      },
      {
        order: { decrement: 1 }
      },
      tx
    )

    // 4. Delete the block
    await trainingBlockRepository.delete(blockId!, tx)
    await relinkPlanWorkouts(tx, planId!, linkedIds)
    queuedRemovals += await clearDaysTakenOver(tx, user.id, planId!, today)

    return { success: true, ...(leftOut.length > 0 && { workoutsNotMoved: leftOut.length }) }
  }, USER_LOCK_TRANSACTION)

  await refreshFueling()

  await processQueuedRemovals(queuedRemovals)
  await queueMovedPlannedWorkouts(user.id, movedPublishedIds)

  return result
})

import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { shiftPlanDates } from '../../../../utils/plan-logic'
import { trainingBlockRepository } from '../../../../utils/repositories/trainingBlockRepository'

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

  return await prisma.$transaction(async (tx) => {
    // Lock the block first, as resize does, so an overlapping resize is counted and can't deadlock
    await tx.$queryRaw`SELECT "id" FROM "TrainingBlock" WHERE "id" = ${blockId} FOR UPDATE`

    const block = await trainingBlockRepository.getById(
      blockId!,
      { include: { weeks: { select: { id: true } } } },
      tx
    )
    if (!block) throw createError({ statusCode: 404, message: 'Block not found' })

    const deltaDays = -block.durationWeeks * 7

    // 1. Delete AI workouts in this block, unlink USER ones
    const weekIds = block.weeks.map((w) => w.id)
    if (weekIds.length > 0) {
      await tx.plannedWorkout.deleteMany({
        where: {
          trainingWeekId: { in: weekIds },
          managedBy: { not: 'USER' }
        }
      })
    }

    // 2. Shift subsequent blocks backward
    await shiftPlanDates(planId!, block.order, deltaDays, tx)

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

    return { success: true }
  })
})

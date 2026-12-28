import { assertPlanEditable } from '../../../../utils/plans/ended-plan'
import { clearDaysTakenOver } from '../../../../utils/plans/replaced-plans'
import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { trainingPlanRepository } from '../../../../utils/repositories/trainingPlanRepository'
import { trainingBlockRepository } from '../../../../utils/repositories/trainingBlockRepository'
import { getUserLocalDate, getUserTimezone } from '../../../../utils/date'
import {
  findPlanWorkoutIds,
  relinkPlanWorkouts,
  shiftUpcomingWorkouts,
  trackPlanFueling
} from '../../../../utils/plan-logic'
import {
  endGeneratedWeeks,
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts
} from '../../../../utils/planned-workout-service'
import { laterDay } from '../../../../utils/plans/insert-weeks'
import { z } from 'zod/v3'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../../utils/user-lock'

const reorderSchema = z.object({
  blocks: z.array(
    z.object({
      id: z.string(),
      order: z.number().int()
    })
  )
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])

  const planId = getRouterParam(event, 'id')
  const body = await readBody(event)

  const validation = reorderSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const { blocks } = validation.data

  const plan = await trainingPlanRepository.getById(planId!, user.id, {
    include: {
      blocks: {
        include: { weeks: true }
      }
    }
  })

  if (!plan) throw createError({ statusCode: 404, message: 'Plan not found' })

  // Nested block ids must belong to this ownership-verified plan (IDOR guard).
  const ownedBlockIds = new Set(plan.blocks.map((b) => b.id))
  for (const b of blocks) {
    if (!ownedBlockIds.has(b.id)) {
      throw createError({ statusCode: 404, message: 'Block not found' })
    }
  }

  const today = getUserLocalDate(await getUserTimezone(user.id))

  let queuedRemovals = 0
  const leftOut: string[] = []
  const refreshFueling = await trackPlanFueling(user.id, planId!, today)
  const movedPublishedIds = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id)
    // Block generation and block edits replace the weeks, so wait for those to finish
    await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${planId} FOR UPDATE`

    const current = await trainingPlanRepository.getById(planId!, user.id, {}, tx)
    if (!current) throw createError({ statusCode: 404, message: 'Plan not found' })
    assertPlanEditable(current)

    const movedIds: string[] = []
    let hasEndedWeeks = false
    const linkedIds = await findPlanWorkoutIds(tx, planId!)

    // 1. Update Orders (scoped to this plan)
    for (const b of blocks) {
      await trainingBlockRepository.updateMany(
        { id: b.id, trainingPlanId: planId! },
        { order: b.order },
        tx
      )
    }

    // 2. Fetch reordered blocks to recalculate dates
    // Read through the transaction so the new order is visible.
    const updatedBlocks = await trainingBlockRepository.list(
      planId!,
      {
        orderBy: { order: 'asc' },
        include: {
          weeks: { orderBy: { weekNumber: 'asc' } }
        }
      },
      tx
    )

    const currentCursor = new Date(plan.startDate!)

    for (const block of updatedBlocks) {
      const oldStartDate = new Date(block.startDate)
      const newStartDate = new Date(currentCursor)
      const deltaDays = Math.round(
        (newStartDate.getTime() - oldStartDate.getTime()) / (1000 * 60 * 60 * 24)
      )

      if (deltaDays !== 0) {
        // The blocks before the first one that moves keep their dates.
        if (!hasEndedWeeks) {
          await endGeneratedWeeks(tx, user.id, planId!, laterDay(newStartDate, today))
          hasEndedWeeks = true
        }
        // Update block start date
        await trainingBlockRepository.update(block.id, { startDate: newStartDate }, tx)

        // Update weeks
        await tx.$executeRaw`
          UPDATE "TrainingWeek"
          SET "startDate" = "startDate" + ${deltaDays}::int * interval '1 day',
              "endDate" = "endDate" + ${deltaDays}::int * interval '1 day'
          WHERE "blockId" = ${block.id}
        `

        // Update workouts. Completed and past ones keep the date they had.
        movedIds.push(
          ...(await shiftUpcomingWorkouts(
            block.weeks.map((w) => w.id),
            deltaDays,
            today,
            tx,
            leftOut
          ))
        )
      }

      // Move cursor forward by block duration
      currentCursor.setUTCDate(currentCursor.getUTCDate() + block.durationWeeks * 7)
    }

    await relinkPlanWorkouts(tx, planId!, linkedIds)
    queuedRemovals = await clearDaysTakenOver(tx, user.id, planId!, today)

    // An import must not remove or move back these workouts before Intervals has the new dates.
    return markMovedPlannedWorkouts(tx, user.id, { id: { in: movedIds } })
  }, USER_LOCK_TRANSACTION)

  await refreshFueling()

  await processQueuedRemovals(queuedRemovals)
  await queueMovedPlannedWorkouts(user.id, movedPublishedIds)

  return { success: true, ...(leftOut.length > 0 && { workoutsNotMoved: leftOut.length }) }
})

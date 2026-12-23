import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { trainingPlanRepository } from '../../../../utils/repositories/trainingPlanRepository'
import { trainingBlockRepository } from '../../../../utils/repositories/trainingBlockRepository'
import { getUserLocalDate, getUserTimezone } from '../../../../utils/date'
import { isIntervalsEventId } from '../../../../utils/intervals'
import {
  isPlannedWorkoutSyncEnabled,
  queueMovedPlannedWorkouts
} from '../../../../utils/planned-workout-service'
import { z } from 'zod/v3'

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
  const syncEnabled = await isPlannedWorkoutSyncEnabled(user.id)

  const movedPublishedIds = await prisma.$transaction(async (tx) => {
    const publishedIds: string[] = []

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
        const interval = `${deltaDays} days`

        // Update block start date
        await trainingBlockRepository.update(block.id, { startDate: newStartDate }, tx)

        // Update weeks
        await tx.$executeRawUnsafe(
          `UPDATE "TrainingWeek"
           SET "startDate" = "startDate" + interval '${interval}',
               "endDate" = "endDate" + interval '${interval}'
           WHERE "blockId" = $1`,
          block.id
        )

        // Update workouts. Completed and past ones keep the date they had.
        const weekIds = block.weeks.map((w) => w.id)
        const workouts = weekIds.length
          ? await tx.plannedWorkout.findMany({
              where: {
                trainingWeekId: { in: weekIds },
                date: { gte: today },
                OR: [{ completed: false }, { completed: null }],
                completionStatus: { not: 'COMPLETED' },
                completedWorkouts: { none: {} }
              },
              select: { id: true, date: true, externalId: true }
            })
          : []
        // Workouts moved into the past would stay there, also when the order is changed back.
        const earliest = new Date(today)
        earliest.setUTCDate(earliest.getUTCDate() - deltaDays)
        if (workouts.some((w) => w.date < earliest)) {
          throw createError({
            statusCode: 409,
            message: 'This order would move upcoming workouts into the past.'
          })
        }
        if (workouts.length > 0) {
          await tx.$executeRawUnsafe(
            `UPDATE "PlannedWorkout"
             SET "date" = "date" + interval '${interval}'
             WHERE "id" = ANY($1)`,
            workouts.map((w) => w.id)
          )
        }
        publishedIds.push(
          ...workouts.filter((w) => isIntervalsEventId(w.externalId)).map((w) => w.id)
        )
      }

      // Move cursor forward by block duration
      currentCursor.setUTCDate(currentCursor.getUTCDate() + block.durationWeeks * 7)
    }

    // An import must not remove or move back these workouts before Intervals has the new dates.
    if (syncEnabled && publishedIds.length > 0) {
      await tx.plannedWorkout.updateMany({
        where: { id: { in: publishedIds } },
        data: { syncStatus: 'PENDING', modifiedLocally: true }
      })
    }

    return publishedIds
  })

  if (syncEnabled) await queueMovedPlannedWorkouts(user.id, movedPublishedIds)

  return { success: true }
})

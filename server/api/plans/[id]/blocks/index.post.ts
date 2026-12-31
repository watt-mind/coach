import { z } from 'zod/v3'

import { requireAuth } from '../../../../utils/auth-guard'
import { getUserLocalDate, getUserTimezone } from '../../../../utils/date'
import { prisma } from '../../../../utils/db'
import {
  findPlanWorkoutIds,
  relinkPlanWorkouts,
  shiftPlanDates,
  trackPlanFueling
} from '../../../../utils/plan-logic'
import {
  endGeneratedWeeks,
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts
} from '../../../../utils/planned-workout-service'
import { assertPlanEditable } from '../../../../utils/plans/ended-plan'
import { updatePlanEnd } from '../../../../utils/plans/goal-days'
import { addUtcDays, laterDay, onWeekdayFrom } from '../../../../utils/plans/insert-weeks'
import { planLastDay } from '../../../../utils/plans/plan-span'
import { getRampBaseMinutes } from '../../../../utils/plans/recent-volume'
import { clearDaysTakenOver } from '../../../../utils/plans/replaced-plans'
import {
  calculateWeekTargets,
  countLoadingWeeks,
  deriveBaseVolumeMinutesFromWeeks,
  isAddedWeekRecovery,
  rhythmWeeks
} from '../../../../utils/plans/week-targets'
import { trainingBlockRepository } from '../../../../utils/repositories/trainingBlockRepository'
import { trainingWeekRepository } from '../../../../utils/repositories/trainingWeekRepository'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../../utils/user-lock'

const createBlockSchema = z.object({
  creationId: z.string().uuid().optional(),
  name: z.string(),
  type: z.string(),
  primaryFocus: z.string(),
  durationWeeks: z.number().int().min(1).max(12),
  order: z.number().int().optional(), // 1-based index
  recoveryWeekIndex: z.number().int().nullable().optional(),
  progressionLogic: z.string().nullable().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])

  const planId = getRouterParam(event, 'id')
  const body = await readBody(event)

  const validation = createBlockSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const {
    creationId: id,
    name,
    type,
    primaryFocus,
    durationWeeks,
    order,
    recoveryWeekIndex,
    progressionLogic
  } = validation.data

  const deltaDays = durationWeeks * 7

  const timezone = await getUserTimezone(user.id)
  const today = getUserLocalDate(timezone)

  const rampBaseMinutes = await getRampBaseMinutes(user.id)

  let movedPublishedIds: string[] = []
  let queuedRemovals = 0
  const leftOut: string[] = []
  const refreshFueling = await trackPlanFueling(user.id, planId!, today)
  const result = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id)
    // Lock the plan so overlapping block edits run one at a time, each from the latest blocks
    await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${planId} AND "userId" = ${user.id} FOR UPDATE`

    const plan = await tx.trainingPlan.findFirst({
      where: { id: planId, userId: user.id },
      include: {
        blocks: { orderBy: { order: 'asc' }, include: { weeks: true } }
      }
    })

    if (!plan) throw createError({ statusCode: 404, message: 'Plan not found' })
    assertPlanEditable(plan)

    const existing = id && plan.blocks.find((block) => block.id === id)
    if (existing) return existing

    // Determine target order
    const targetOrder = order ?? plan.blocks.length + 1
    if (targetOrder < 1 || targetOrder > plan.blocks.length + 1) {
      throw createError({
        statusCode: 400,
        message: `Block order must be between 1 and ${plan.blocks.length + 1}`
      })
    }

    const linkedIds = await findPlanWorkoutIds(tx, plan.id)

    // 1. Shift orders and dates of existing blocks
    if (targetOrder <= plan.blocks.length) {
      // Shift orders
      await trainingBlockRepository.updateMany(
        {
          trainingPlanId: planId,
          order: { gte: targetOrder }
        },
        {
          order: { increment: 1 }
        },
        tx
      )

      const firstMovedDay = plan.blocks.find((b) => b.order === targetOrder)?.startDate
      if (firstMovedDay) {
        await endGeneratedWeeks(tx, user.id, planId!, laterDay(firstMovedDay, today))
      }

      // Shift dates
      const movedIds = await shiftPlanDates(planId!, targetOrder - 1, deltaDays, today, tx, leftOut)
      movedPublishedIds = await markMovedPlannedWorkouts(tx, user.id, {
        id: { in: movedIds }
      })
    }

    // 2. Calculate Start Date for the new block
    let startDate: Date
    if (targetOrder === 1) {
      startDate = plan.startDate || new Date()
    } else {
      const prevBlock = plan.blocks.find((b) => b.order === targetOrder - 1)
      if (!prevBlock) throw new Error('Previous block not found for calculation')

      // Of the weeks themselves, as there can be free days between them.
      const before = plan.blocks.filter((b) => b.order < targetOrder)
      startDate = addUtcDays(new Date(planLastDay(before)!), 1)
    }

    // Behind weeks that are all over, the block would lie in the past.
    if (targetOrder > plan.blocks.length) startDate = onWeekdayFrom(startDate, today)

    // 3. Create the block
    const newBlock = await trainingBlockRepository.create(
      {
        ...(id && { id }),
        trainingPlanId: planId!,
        name,
        type,
        primaryFocus,
        durationWeeks,
        order: targetOrder,
        recoveryWeekIndex,
        progressionLogic,
        startDate
      },
      tx
    )

    // 4. Create weeks for the new block, inheriting the plan's loading volume (CW-318)
    const baseVolumeMinutes = deriveBaseVolumeMinutesFromWeeks(
      plan.blocks.flatMap((b: any) =>
        (b.weeks || []).map((week: any) => ({ ...week, blockType: b.type }))
      ),
      { volumeMinutes: (plan as any).weeklyVolumeMinutes, today }
    )
    const recoveryRhythm = recoveryWeekIndex || (plan as any).recoveryRhythm || 4

    let loadingWeekOrdinal = countLoadingWeeks(
      plan.blocks.flatMap((b) => b.weeks || []),
      today,
      startDate
    )

    const before = rhythmWeeks(plan.blocks.filter((b) => b.order < targetOrder))
    const [next] = rhythmWeeks(plan.blocks.filter((b) => b.order >= targetOrder))

    for (let i = 1; i <= durationWeeks; i++) {
      const weekStart = new Date(startDate)
      weekStart.setUTCDate(weekStart.getUTCDate() + (i - 1) * 7)

      const weekEnd = new Date(weekStart)
      weekEnd.setUTCDate(weekEnd.getUTCDate() + 6)

      const isRecovery = isAddedWeekRecovery({
        before,
        next: i === durationWeeks ? next : undefined,
        recoveryRhythm,
        blockType: type
      })
      before.push({ isRecovery, blockType: type })
      if (!isRecovery && weekEnd >= today) loadingWeekOrdinal++
      const targets = calculateWeekTargets({
        blockType: type,
        weekNumber: i,
        blockDurationWeeks: durationWeeks,
        isRecovery,
        baseVolumeMinutes,
        rampBaseMinutes,
        loadingWeekOrdinal: Math.max(1, loadingWeekOrdinal)
      })

      await trainingWeekRepository.create(
        {
          blockId: newBlock.id,
          weekNumber: i,
          startDate: weekStart,
          endDate: weekEnd,
          isRecovery,
          ...targets
        },
        tx
      )
    }

    await relinkPlanWorkouts(tx, plan.id, linkedIds)
    await updatePlanEnd(tx, user.id, plan.id, timezone)
    queuedRemovals = await clearDaysTakenOver(tx, user.id, plan.id, today)

    return newBlock
  }, USER_LOCK_TRANSACTION)

  await refreshFueling()

  await processQueuedRemovals(queuedRemovals)
  await queueMovedPlannedWorkouts(user.id, movedPublishedIds)

  return leftOut.length > 0 ? { ...result, workoutsNotMoved: leftOut.length } : result
})

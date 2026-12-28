import { assertPlanEditable } from '../../../../utils/plans/ended-plan'
import { updatePlanEnd } from '../../../../utils/plans/goal-days'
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
  endGeneratedWeeks,
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts,
  removeGeneratedPlannedWorkouts
} from '../../../../utils/planned-workout-service'
import { addUtcDays, laterDay } from '../../../../utils/plans/insert-weeks'
import { getRampBaseMinutes } from '../../../../utils/plans/recent-volume'
import {
  calculateWeekTargets,
  countLoadingWeeks,
  deriveBaseVolumeMinutesFromWeeks,
  isAddedWeekRecovery,
  retargetWeeks,
  rhythmWeeks
} from '../../../../utils/plans/week-targets'
import { trainingBlockRepository } from '../../../../utils/repositories/trainingBlockRepository'
import { trainingWeekRepository } from '../../../../utils/repositories/trainingWeekRepository'
import { z } from 'zod/v3'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../../utils/user-lock'

const updateBlockSchema = z.object({
  name: z.string().optional(),
  type: z.string().optional(),
  primaryFocus: z.string().optional(),
  durationWeeks: z.number().int().min(1).max(12).optional(),
  recoveryWeekIndex: z.number().int().nullable().optional(),
  progressionLogic: z.string().nullable().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])

  const planId = getRouterParam(event, 'id')
  const blockId = getRouterParam(event, 'blockId')
  const body = await readBody(event)

  const validation = updateBlockSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const { name, type, primaryFocus, durationWeeks, recoveryWeekIndex, progressionLogic } =
    validation.data

  // Verify ownership and existence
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

  const timezone = await getUserTimezone(user.id)
  const today = getUserLocalDate(timezone)

  const rampBaseMinutes = durationWeeks === undefined ? null : await getRampBaseMinutes(user.id)

  let movedPublishedIds: string[] = []
  let queuedRemovals = 0
  const leftOut: string[] = []
  const refreshFueling = await trackPlanFueling(user.id, planId!, today)
  const result = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id)
    // Lock the plan so overlapping block edits run one at a time, each from the latest blocks
    await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${planId} FOR UPDATE`

    const block = await trainingBlockRepository.getById(
      blockId!,
      {
        include: {
          plan: {
            select: {
              status: true,
              isTemplate: true,
              recoveryRhythm: true,
              weeklyVolumeMinutes: true,
              blocks: {
                select: {
                  type: true,
                  order: true,
                  weeks: { select: { isRecovery: true, weekNumber: true } }
                }
              }
            }
          },
          weeks: { orderBy: { weekNumber: 'asc' } }
        }
      },
      tx
    )
    if (!block) throw createError({ statusCode: 404, message: 'Block not found' })
    assertPlanEditable(block.plan as any)

    let finalDuration = block.durationWeeks

    // The taper is the only phase whose type and length decide on the share of the volume
    const isTaperChange =
      [block.type, type].includes('PEAK') &&
      ((type !== undefined && type !== block.type) ||
        (durationWeeks !== undefined && durationWeeks !== block.durationWeeks))
    if (isTaperChange) {
      const blocks = await tx.trainingBlock.findMany({
        where: { trainingPlanId: planId },
        include: { weeks: true }
      })
      const retargeted = retargetWeeks({
        blocks,
        chosenVolumeMinutes: (block.plan as any).weeklyVolumeMinutes,
        blockId: block.id,
        change: { type, durationWeeks }
      })
      for (const { id, volumeTargetMinutes, tssTarget } of retargeted) {
        const isOver = block.weeks.some((week) => week.id === id && week.endDate < today)
        if (isOver) continue
        await trainingWeekRepository.update(id, { volumeTargetMinutes, tssTarget }, tx)
      }
    }

    // Handle Duration Change
    if (durationWeeks !== undefined && durationWeeks !== block.durationWeeks) {
      const deltaWeeks = durationWeeks - block.durationWeeks
      const deltaDays = deltaWeeks * 7
      finalDuration = durationWeeks
      const linkedIds = await findPlanWorkoutIds(tx, planId!)
      // From here on the weeks go away or get other dates.
      const firstChangedDay = addUtcDays(
        block.startDate,
        Math.min(durationWeeks, block.durationWeeks) * 7
      )
      await endGeneratedWeeks(tx, user.id, planId!, laterDay(firstChangedDay, today))

      if (deltaWeeks > 0) {
        // 1. Add new weeks
        const lastWeek = block.weeks[block.weeks.length - 1]
        if (!lastWeek)
          throw createError({ statusCode: 500, message: 'Block has no weeks to extend from' })

        // Inherit the block's loading volume instead of resetting to defaults (CW-318)
        const blockType = type || block.type
        const baseVolumeMinutes = deriveBaseVolumeMinutesFromWeeks(
          block.weeks.map((week) => ({ ...week, blockType: block.type })),
          { volumeMinutes: (block.plan as any).weeklyVolumeMinutes, today }
        )
        // Null removes the block's override, which only an omitted field keeps.
        const override =
          recoveryWeekIndex === undefined ? block.recoveryWeekIndex : recoveryWeekIndex
        const recoveryRhythm = override || (block.plan as any).recoveryRhythm || 4

        const planWeeks = await tx.trainingWeek.findMany({
          where: { block: { trainingPlanId: planId } },
          select: {
            isRecovery: true,
            volumeTargetMinutes: true,
            tssTarget: true,
            startDate: true,
            endDate: true
          }
        })
        let loadingWeekOrdinal = countLoadingWeeks(planWeeks, today, lastWeek.endDate)

        const planBlocks: Parameters<typeof rhythmWeeks>[0] = (block.plan as any).blocks
        const before = rhythmWeeks([
          ...planBlocks.filter((b) => b.order < block.order),
          { ...block, type: blockType }
        ])
        const [next] = rhythmWeeks(planBlocks.filter((b) => b.order > block.order))

        for (let i = 1; i <= deltaWeeks; i++) {
          const newWeekNumber = block.durationWeeks + i
          const startDate = new Date(lastWeek.endDate)
          startDate.setUTCDate(startDate.getUTCDate() + (i - 1) * 7 + 1)

          const endDate = new Date(startDate)
          endDate.setUTCDate(endDate.getUTCDate() + 6)

          const isRecovery = isAddedWeekRecovery({
            before,
            next: i === deltaWeeks ? next : undefined,
            recoveryRhythm,
            blockType
          })
          before.push({ isRecovery, blockType })
          if (!isRecovery && endDate >= today) loadingWeekOrdinal++
          const targets = calculateWeekTargets({
            blockType,
            weekNumber: newWeekNumber,
            blockDurationWeeks: durationWeeks,
            isRecovery,
            baseVolumeMinutes,
            rampBaseMinutes,
            loadingWeekOrdinal: Math.max(1, loadingWeekOrdinal)
          })

          await trainingWeekRepository.create(
            {
              blockId: block.id,
              weekNumber: newWeekNumber,
              startDate,
              endDate,
              isRecovery,
              ...targets
            },
            tx
          )
        }
      } else {
        // 2. Remove extra weeks
        const weeksToDelete = block.weeks.filter((w) => w.weekNumber > durationWeeks)
        const weekIdsToDelete = weeksToDelete.map((w) => w.id)

        if (weekIdsToDelete.length > 0) {
          queuedRemovals = await removeGeneratedPlannedWorkouts(tx, user.id, weekIdsToDelete, today)
          await trainingWeekRepository.deleteMany({ id: { in: weekIdsToDelete } }, tx)
        }
      }

      // 3. Shift all subsequent blocks/weeks/workouts
      const movedIds = await shiftPlanDates(planId!, block.order, deltaDays, today, tx, leftOut)
      movedPublishedIds = await markMovedPlannedWorkouts(tx, user.id, {
        id: { in: movedIds }
      })
      await relinkPlanWorkouts(tx, planId!, linkedIds)
    }

    // Update the block metadata
    const updatedBlock = await trainingBlockRepository.update(
      blockId!,
      {
        name,
        type,
        primaryFocus,
        durationWeeks: finalDuration,
        recoveryWeekIndex,
        progressionLogic
      },
      tx
    )
    if (finalDuration !== block.durationWeeks) {
      await updatePlanEnd(tx, user.id, planId!, timezone)
      queuedRemovals += await clearDaysTakenOver(tx, user.id, planId!, today)
    }

    return updatedBlock
  }, USER_LOCK_TRANSACTION)

  await refreshFueling()

  await processQueuedRemovals(queuedRemovals)
  await queueMovedPlannedWorkouts(user.id, movedPublishedIds)

  return leftOut.length > 0 ? { ...result, workoutsNotMoved: leftOut.length } : result
})

import { createError } from 'h3'
import { prisma } from '../db'
import { getUserLocalDate, getUserTimezone } from '../date'
import {
  findPlanWorkoutIds,
  relinkPlanWorkouts,
  shiftUpcomingWorkouts,
  trackPlanFueling
} from '../plan-logic'
import {
  calculateWeekTargets,
  deriveBaseVolumeMinutesFromWeeks,
  isAddedWeekRecovery,
  rhythmWeeks,
  retargetWeeks,
  recalculateUpcomingWeeks
} from '../plans/week-targets'
import {
  endGeneratedWeeks,
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts,
  removeGeneratedPlannedWorkouts
} from '../planned-workout-service'
import { clearDaysTakenOver } from '../plans/replaced-plans'
import { addUtcDays, laterDay } from '../plans/insert-weeks'
import { MAX_BLOCK_WEEKS } from '../plans/block-durations'
import { isGoalDay, type GoalDates } from '../plans/goal-days'
import { getRampBaseMinutes } from '../plans/recent-volume'
import { calendarDaysBetween } from '../../../shared/event-dates'
import { planBlockStarts } from '../../../shared/plan-block-dates'
import { isRestWeek } from '../../../shared/rest-week'
import { trainingPlanRepository } from '../repositories/trainingPlanRepository'
import { hasPlanEnded } from '../plans/ended-plan'
import { trainingBlockRepository } from '../repositories/trainingBlockRepository'
import { trainingWeekRepository } from '../repositories/trainingWeekRepository'
import { lockUser } from '../user-lock'

export interface PlanSettings {
  volumeHours?: number
  recoveryRhythm?: number
  strategy?: string
  customInstructions?: string
}

export const planService = {
  /**
   * Changes the settings an athlete chose in the plan wizard. Weeks that are over keep their
   * targets; workouts change only when they are generated again.
   */
  async updateSettings(userId: string, planId: string, settings: PlanSettings) {
    const { volumeHours, strategy, customInstructions } = settings
    const weeklyVolumeMinutes = volumeHours ? Math.round(volumeHours * 60) : undefined
    const rampBaseMinutes = volumeHours ? await getRampBaseMinutes(userId) : null
    const today = getUserLocalDate(await getUserTimezone(userId))

    return prisma.$transaction(
      async (tx) => {
        // Block generation and block edits replace the weeks, so wait for those to finish
        await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${planId} FOR UPDATE`

        const plan = await trainingPlanRepository.getById(
          planId,
          userId,
          { include: { blocks: { include: { weeks: true } } } },
          tx
        )
        if (!plan) throw createError({ statusCode: 404, message: 'Plan not found' })
        if (hasPlanEnded(plan.status)) {
          throw createError({
            statusCode: 409,
            message: 'This plan has ended, so its settings can no longer be changed.'
          })
        }

        const recoveryRhythm =
          settings.recoveryRhythm === plan.recoveryRhythm ? undefined : settings.recoveryRhythm
        const weeks = recalculateUpcomingWeeks({
          blocks: plan.blocks as any[],
          today,
          baseVolumeMinutes: weeklyVolumeMinutes,
          recoveryRhythm,
          rampBaseMinutes,
          chosenVolumeMinutes: plan.weeklyVolumeMinutes
        })

        await tx.trainingPlan.update({
          where: { id: planId, userId },
          data: { weeklyVolumeMinutes, recoveryRhythm, strategy, customInstructions }
        })
        if (recoveryRhythm) {
          await tx.trainingBlock.updateMany({
            where: { trainingPlanId: planId, weeks: { some: { endDate: { gte: today } } } },
            data: { recoveryWeekIndex: recoveryRhythm }
          })
        }
        for (const { id, ...targets } of weeks) {
          await tx.trainingWeek.update({ where: { id }, data: targets })
        }

        return { success: true, updatedWeeks: weeks.length }
      },
      { timeout: 20000 }
    )
  },

  /**
   * Declaratively replans the structure of a training plan.
   * Handles adding, deleting, updating blocks and reflowing all dates.
   * Blocks missing from `newBlockConfigs` are deleted, so with `baseBlocks`, the blocks the edit
   * started from, an edit of an older timeline is refused.
   */
  async replanStructure(
    userId: string,
    planId: string,
    newBlockConfigs: any[],
    baseBlocks?: Array<{ id: string; updatedAt: string | Date }>
  ) {
    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)
    const rampBaseMinutes = await getRampBaseMinutes(userId)

    let queuedRemovals = 0
    const leftOut: string[] = []
    const refreshFueling = await trackPlanFueling(userId, planId, today)
    const movedPublishedIds = await prisma.$transaction(
      async (tx) => {
        await lockUser(tx, userId)
        // Block generation and block edits replace the weeks, so wait for those to finish
        await tx.$queryRaw`SELECT "id" FROM "TrainingPlan" WHERE "id" = ${planId} FOR UPDATE`

        const plan = await trainingPlanRepository.getById(
          planId,
          userId,
          {
            include: {
              blocks: { include: { weeks: true } },
              goal: { include: { events: { where: { userId } } } }
            }
          },
          tx
        )
        if (!plan) throw new Error('Plan not found')
        // Its last sessions stay until the next plan starts, so they must not move into that one.
        if (hasPlanEnded(plan.status)) {
          throw createError({
            statusCode: 409,
            message: 'This plan has ended, so its settings can no longer be changed.'
          })
        }

        const isCurrent =
          !baseBlocks ||
          (baseBlocks.length === plan.blocks.length &&
            plan.blocks.every((block) =>
              baseBlocks.some(
                (base) =>
                  base.id === block.id &&
                  new Date(base.updatedAt).getTime() === block.updatedAt.getTime()
              )
            ))
        const hasUnknownBlock = newBlockConfigs.some(
          ({ id }) => id && !id.startsWith('new-') && !plan.blocks.some((block) => block.id === id)
        )
        if (!isCurrent || hasUnknownBlock) {
          throw createError({
            statusCode: 409,
            message:
              'The timeline of this plan was changed in the meantime. Reload the page and make your change again.'
          })
        }

        // Plans of older releases can have longer blocks, which may stay as they are.
        for (const { id, durationWeeks } of newBlockConfigs) {
          const stored = plan.blocks.find((block) => block.id === id)?.durationWeeks ?? 0
          if (durationWeeks > Math.max(MAX_BLOCK_WEEKS, stored)) {
            throw createError({
              statusCode: 400,
              message: `A block can have at most ${MAX_BLOCK_WEEKS} weeks.`
            })
          }
        }

        // Older plans don't store the wizard's volumeHours, so recover the athlete's loading
        // volume from the weeks that already exist. (CW-318)
        const baseVolumeMinutes = deriveBaseVolumeMinutesFromWeeks(
          plan.blocks.flatMap((b) =>
            ((b as any).weeks || []).map((week: any) => ({ ...week, blockType: b.type }))
          ),
          { volumeMinutes: plan.weeklyVolumeMinutes, today }
        )
        // New weeks build up from the athlete's recent training, like those of a new plan. (CW-320)
        let loadingWeekOrdinal = 0

        const movedIds: string[] = []
        const linkedIds = await findPlanWorkoutIds(tx, planId)

        // The weeks generated for a day whose week goes away or moves no longer count as current.
        const changedDays: Date[] = []
        const blockStarts = planBlockStarts(plan.startDate!, plan.blocks, newBlockConfigs)
        for (const [index, { id, durationWeeks }] of newBlockConfigs.entries()) {
          const start = blockStarts[index]!
          const stored = plan.blocks.find((block) => block.id === id)
          // The first block of some plans starts at another time of the same day.
          const movedDays = stored && calendarDaysBetween(stored.startDate, start)
          if (!stored || movedDays) changedDays.push(start)
          else if (stored.durationWeeks !== durationWeeks) {
            changedDays.push(addUtcDays(start, Math.min(stored.durationWeeks, durationWeeks) * 7))
          }
        }
        for (const block of plan.blocks) {
          if (!newBlockConfigs.some(({ id }) => id === block.id)) changedDays.push(block.startDate)
        }
        if (changedDays.length > 0) {
          const firstDay = new Date(Math.min(...changedDays.map((day) => day.getTime())))
          await endGeneratedWeeks(tx, userId, planId, laterDay(firstDay, today))
        }

        // 1. Delete blocks that are no longer in the plan
        const newBlockIds = new Set(
          newBlockConfigs.map((b) => b.id).filter((id) => id && !id.startsWith('new-'))
        )
        const blocksToDelete = plan.blocks.filter((b) => !newBlockIds.has(b.id))

        for (const block of blocksToDelete) {
          const weekIds = (block as any).weeks.map((w: any) => w.id)
          queuedRemovals += await removeGeneratedPlannedWorkouts(tx, userId, weekIds, today)
          await trainingBlockRepository.delete(block.id, tx)
        }

        // 2. Process and Order Blocks
        let planEnd = new Date(plan.startDate!)

        const weeksOf = (config: any) => {
          const stored = plan.blocks.find((b) => b.id === config?.id) as any
          const kept = (stored?.weeks ?? []).filter(
            (w: any) => w.weekNumber <= config.durationWeeks
          )
          return rhythmWeeks([{ type: config?.type, order: 0, weeks: kept }])
        }
        const before: ReturnType<typeof rhythmWeeks> = []

        for (const [index, config] of newBlockConfigs.entries()) {
          let blockId = config.id
          const isNew = !blockId || blockId.startsWith('new-')

          let block: any
          const blockStartDate = blockStarts[index]!

          if (isNew) {
            block = await trainingBlockRepository.create(
              {
                trainingPlanId: planId,
                name: config.name,
                type: config.type,
                primaryFocus: config.primaryFocus,
                durationWeeks: config.durationWeeks,
                order: config.order,
                startDate: blockStartDate,
                recoveryWeekIndex: config.recoveryWeekIndex,
                progressionLogic: config.progressionLogic
              },
              tx
            )
            blockId = block.id
          } else {
            await trainingBlockRepository.update(
              blockId,
              {
                name: config.name,
                type: config.type,
                primaryFocus: config.primaryFocus,
                durationWeeks: config.durationWeeks,
                order: config.order,
                startDate: blockStartDate,
                recoveryWeekIndex: config.recoveryWeekIndex,
                progressionLogic: config.progressionLogic
              },
              tx
            )
          }

          // 3. Handle Weeks for this block
          const existingBlock = plan.blocks.find((b) => b.id === blockId)
          const existingWeeks = isNew ? [] : (existingBlock as any)?.weeks || []
          const oldDuration = existingWeeks.length
          const newDuration = config.durationWeeks
          const dayInBlock = (offset: number) => {
            const day = new Date(blockStartDate)
            day.setUTCDate(day.getUTCDate() + offset)
            return day
          }
          const isUpcoming = (weekNumber: number) => dayInBlock(weekNumber * 7 - 1) >= today
          loadingWeekOrdinal += existingWeeks.filter(
            (w: any) =>
              w.weekNumber <= newDuration &&
              !w.isRecovery &&
              !isRestWeek(w) &&
              isUpcoming(w.weekNumber)
          ).length

          for (const week of retargetWeeks({
            blocks: plan.blocks as any[],
            chosenVolumeMinutes: plan.weeklyVolumeMinutes,
            blockId,
            change: { type: config.type, durationWeeks: newDuration }
          })) {
            if (!isUpcoming(week.weekNumber)) continue
            const { volumeTargetMinutes, tssTarget } = week
            await trainingWeekRepository.update(week.id, { volumeTargetMinutes, tssTarget }, tx)
          }

          before.push(...weeksOf(config))
          if (newDuration > oldDuration) {
            const override =
              config.recoveryWeekIndex === undefined
                ? (existingBlock as any)?.recoveryWeekIndex
                : config.recoveryWeekIndex
            const recoveryRhythm = override || plan.recoveryRhythm || 4
            for (let i = oldDuration + 1; i <= newDuration; i++) {
              const weekStart = dayInBlock((i - 1) * 7)
              const weekEnd = dayInBlock(i * 7 - 1)

              const isRecovery = isAddedWeekRecovery({
                before,
                next: i === newDuration ? weeksOf(newBlockConfigs[index + 1])[0] : undefined,
                recoveryRhythm,
                blockType: config.type
              })
              before.push({ isRecovery, blockType: config.type })
              if (!isRecovery && isUpcoming(i)) loadingWeekOrdinal++
              const targets = calculateWeekTargets({
                blockType: config.type,
                weekNumber: i,
                blockDurationWeeks: newDuration,
                isRecovery,
                baseVolumeMinutes,
                rampBaseMinutes,
                loadingWeekOrdinal: Math.max(1, loadingWeekOrdinal)
              })

              await trainingWeekRepository.create(
                {
                  blockId: blockId!,
                  weekNumber: i,
                  startDate: weekStart,
                  endDate: weekEnd,
                  isRecovery,
                  ...targets
                },
                tx
              )
            }
          } else if (newDuration < oldDuration) {
            const weeksToDelete = existingWeeks.filter((w: any) => w.weekNumber > newDuration)
            const weekIdsToDelete = weeksToDelete.map((w: any) => w.id)
            if (weekIdsToDelete.length > 0) {
              queuedRemovals += await removeGeneratedPlannedWorkouts(
                tx,
                userId,
                weekIdsToDelete,
                today
              )
              await trainingWeekRepository.deleteMany({ id: { in: weekIdsToDelete } }, tx)
            }
          }

          // 4. Reflow Existing Weeks and Workouts Dates
          if (!isNew) {
            const originalBlock = plan.blocks.find((b) => b.id === blockId)!
            const interval = Math.round(
              (blockStartDate.getTime() - new Date(originalBlock.startDate).getTime()) /
                (1000 * 60 * 60 * 24)
            )
            // Only weeks that predate this replan; extension weeks are already on their new dates.
            const weekIds = (originalBlock as any).weeks.map((w: any) => w.id)

            if (interval !== 0 && weekIds.length > 0) {
              await tx.$executeRaw`
              UPDATE "TrainingWeek"
              SET "startDate" = "startDate" + ${interval}::int * interval '1 day',
                  "endDate" = "endDate" + ${interval}::int * interval '1 day'
              WHERE "id" = ANY(${weekIds})
            `

              // Completed and past workouts keep the date they had.
              movedIds.push(...(await shiftUpcomingWorkouts(weekIds, interval, today, tx, leftOut)))
            }
          }

          planEnd = addUtcDays(blockStartDate, config.durationWeeks * 7)
        }

        await relinkPlanWorkouts(tx, planId, linkedIds)
        queuedRemovals += await clearDaysTakenOver(tx, userId, planId, today)

        // 5. Update Plan End Date. A plan for an event keeps the day of the event.
        if (
          !plan.targetDate ||
          !plan.goal ||
          !isGoalDay(plan.targetDate, plan.goal as unknown as GoalDates, timezone)
        ) {
          await trainingPlanRepository.update(planId, userId, { targetDate: planEnd }, tx)
        }

        return movedIds.length > 0
          ? await markMovedPlannedWorkouts(tx, userId, { id: { in: movedIds } })
          : []
      },
      { timeout: 20000 }
    )

    await refreshFueling()
    await processQueuedRemovals(queuedRemovals)
    await queueMovedPlannedWorkouts(userId, movedPublishedIds)

    return { success: true, ...(leftOut.length > 0 && { workoutsNotMoved: leftOut.length }) }
  }
}

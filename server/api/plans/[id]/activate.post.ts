import { z } from 'zod'
import { trainingPlanRepository } from '../../../utils/repositories/trainingPlanRepository'
import { trainingBlockRepository } from '../../../utils/repositories/trainingBlockRepository'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { requireAuth } from '../../../utils/auth-guard'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { getUserTimezone, getUserLocalDate, getStartOfDayUTC } from '../../../utils/date'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { buildTemplateStructureWriteData } from '../../../utils/canonical-planned-workout-write'
import { checkQuota } from '../../../utils/quotas/engine'

function normalizeStartDate(value: unknown) {
  // YYYY-MM-DD, or an ISO timestamp from older callers (normalized to its UTC day).
  const match =
    typeof value === 'string'
      ? /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
          value
        )
      : null
  const day = new Date(match?.[1] ?? '')
  const raw = new Date(match?.[0] ?? '')
  // Date rolls 2026-02-30 over into March, so the calendar day has to round-trip.
  if (
    Number.isNaN(day.getTime()) ||
    Number.isNaN(raw.getTime()) ||
    day.toISOString().slice(0, 10) !== match![1]
  ) {
    throw createError({ statusCode: 400, message: 'Invalid start date.' })
  }
  return new Date(Date.UTC(raw.getUTCFullYear(), raw.getUTCMonth(), raw.getUTCDate()))
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['plan:write'])

  const planId = getRouterParam(event, 'id')
  const userId = authUser.id

  if (!planId) throw createError({ statusCode: 400, message: 'Plan ID required' })

  const plan = await trainingPlanRepository.getById(planId, userId, {
    include: {
      blocks: {
        orderBy: { order: 'asc' },
        include: {
          weeks: {
            orderBy: { weekNumber: 'asc' },
            include: {
              workouts: true
            }
          }
        }
      }
    }
  })

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Plan not found' })
  }

  // Archive the other active plans and cleanup their workouts
  const archiveOtherPlans = async (fromDate: Date) => {
    const activePlans = await trainingPlanRepository.list(userId, { status: 'ACTIVE' })
    for (const p of activePlans.filter((p) => !p.isTemplate && p.id !== planId)) {
      await trainingPlanRepository.cleanupWorkouts(userId, p.id, fromDate)
    }

    await trainingPlanRepository.archiveAllExcept(userId, planId)
  }

  if (plan.status !== 'DRAFT' && !plan.isTemplate) {
    // Finishes an activation that stopped before the previous plan was archived.
    if (plan.status === 'ACTIVE') {
      await archiveOtherPlans(plan.startDate ?? getUserLocalDate(await getUserTimezone(userId)))
    }
    return { success: true, message: 'Plan is already active or archived' }
  }

  const body = await readBody(event).catch(() => ({}))
  const timezone = await getUserTimezone(userId)

  let startDate: Date
  if (body?.startDate !== undefined && body.startDate !== null) {
    startDate = normalizeStartDate(body.startDate)
  } else {
    startDate = getUserLocalDate(timezone)
  }

  const anchorWorkoutIds = body?.anchorWorkoutIds || []
  if (body?.anchorWorkoutIds) {
    await plannedWorkoutRepository.assertOwned(userId, anchorWorkoutIds)
  }

  // Activating a draft generates its blocks, so refuse before anything changes.
  if (!plan.isTemplate && plan.blocks.length > 0) {
    try {
      await checkQuota(userId, 'weekly_plan_generation')
    } catch (error: any) {
      if (error.statusCode !== 429) throw error
      throw createError({ statusCode: 429, message: error.message, data: error.data })
    }
  }

  // 2. Handle Template vs Draft
  if (plan.isTemplate) {
    await archiveOtherPlans(startDate)

    const settingsByType = new Map<string, any>()
    for (const block of plan.blocks) {
      const blockWeeks = 'weeks' in block && Array.isArray(block.weeks) ? block.weeks : []
      for (const week of blockWeeks) {
        for (const workout of week.workouts) {
          const type = workout.type || 'Ride'
          if (!settingsByType.has(type)) {
            settingsByType.set(type, await sportSettingsRepository.getForActivityType(userId, type))
          }
        }
      }
    }

    const templateStructureFields = (workout: any) => {
      if (!workout.structuredWorkout) return {}
      const settings = settingsByType.get(workout.type || 'Ride') || {}
      return buildTemplateStructureWriteData({
        structure: workout.structuredWorkout,
        sportSettings: settings,
        preservePlannedDuration: workout.durationSec,
        syncStatus: 'LOCAL_ONLY'
      }).data
    }

    // Clone the template into a new ACTIVE plan
    const newPlan = await trainingPlanRepository.create({
      userId,
      goalId: plan.goalId,
      name: plan.name ? `${plan.name} (Active)` : 'New Plan from Template',
      description: plan.description,
      strategy: plan.strategy,
      status: 'ACTIVE',
      startDate: startDate,
      targetDate: plan.targetDate,
      blocks: {
        create: plan.blocks.map((block: any) => {
          const blockStartDate = new Date(startDate)
          // Calculate block start based on cumulative weeks of previous blocks
          let weeksBefore = 0
          for (const b of plan.blocks) {
            if (b.order < block.order) weeksBefore += b.durationWeeks
          }
          blockStartDate.setUTCDate(blockStartDate.getUTCDate() + weeksBefore * 7)

          return {
            order: block.order,
            name: block.name,
            type: block.type,
            primaryFocus: block.primaryFocus,
            startDate: blockStartDate,
            durationWeeks: block.durationWeeks,
            recoveryWeekIndex: block.recoveryWeekIndex,
            weeks: {
              create: block.weeks.map((week: any) => {
                const weekStartDate = new Date(blockStartDate)
                weekStartDate.setUTCDate(weekStartDate.getUTCDate() + (week.weekNumber - 1) * 7)
                const weekEndDate = new Date(weekStartDate)
                weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6)

                return {
                  weekNumber: week.weekNumber,
                  startDate: weekStartDate,
                  endDate: weekEndDate,
                  volumeTargetMinutes: week.volumeTargetMinutes,
                  tssTarget: week.tssTarget,
                  isRecovery: week.isRecovery,
                  focus: week.focus,
                  workouts: {
                    create: week.workouts.map((workout: any) => {
                      const structureFields = templateStructureFields(workout)
                      // Template stores relative dayIndex (0-6, Mon-Sun)
                      const dayOffset =
                        workout.dayIndex !== null && workout.dayIndex !== undefined
                          ? workout.dayIndex
                          : (() => {
                              // Fallback for older templates using epoch-date hack
                              const jsDay = new Date(workout.date).getDay() // 0=Sun, 1=Mon
                              return jsDay === 0 ? 6 : jsDay - 1
                            })()

                      const workoutDate = new Date(weekStartDate)
                      workoutDate.setUTCDate(workoutDate.getUTCDate() + dayOffset)

                      return {
                        userId,
                        externalId: `plan_${Math.random().toString(36).substr(2, 9)}`,
                        date: workoutDate,
                        dayIndex: dayOffset,
                        weekIndex: workout.weekIndex,
                        title: workout.title,
                        description: workout.description,
                        type: workout.type,
                        category: workout.category,
                        ...structureFields,
                        completionStatus: 'PENDING'
                      }
                    })
                  }
                }
              })
            }
          }
        })
      }
    })

    return { success: true, planId: newPlan.id }
  }

  // 3. Activate existing DRAFT Plan
  const activated = await trainingPlanRepository.activateDraft(
    planId,
    userId,
    body?.startDate ? { startDate } : {}
  )
  if (!activated) {
    return { success: true, message: 'Plan is already active or archived' }
  }

  // 4. Trigger generation only after final activation/confirmation.
  const requestedAt = new Date().toISOString()
  const dispatchBlock = (index: number) =>
    dispatchTask(
      'generate-training-block',
      {
        userId,
        blockId: plan.blocks[index]!.id,
        anchorWorkoutIds: index === 0 ? anchorWorkoutIds : undefined,
        // Only generate detailed intervals for the first week of the first block.
        triggerStructureForWeekNumber: index === 0 ? 1 : undefined,
        // One activation takes one unit of the allowance, however many blocks it has.
        countsTowardQuota: index === 0,
        requestedAt
      },
      {
        tags: [`user:${userId}`],
        concurrencyKey: userId
      }
    )

  let anchorLinks: Array<{ id: string; trainingWeekId: string | null }> = []
  try {
    // Unlink anchored workouts
    if (anchorWorkoutIds.length > 0) {
      anchorLinks = await prisma.plannedWorkout.findMany({
        where: { id: { in: anchorWorkoutIds }, userId },
        select: { id: true, trainingWeekId: true }
      })
      await prisma.plannedWorkout.updateMany({
        where: { id: { in: anchorWorkoutIds }, userId },
        data: { trainingWeekId: null }
      })
    }

    if (plan.blocks.length > 0) await dispatchBlock(0)
  } catch (error) {
    // Nothing is queued: leave the draft as it was, and the current plan in place.
    await trainingPlanRepository.update(planId, userId, {
      status: 'DRAFT',
      startDate: plan.startDate
    })
    for (const link of anchorLinks) {
      await prisma.plannedWorkout.updateMany({
        where: { id: link.id, userId },
        data: { trainingWeekId: link.trainingWeekId }
      })
    }
    throw error
  }

  for (let i = 1; i < plan.blocks.length; i++) {
    try {
      await dispatchBlock(i)
    } catch (error) {
      // The plan is under way; this block can be generated from the plan page.
      console.error(`Failed to queue generation for block ${plan.blocks[i]!.id}:`, error)
    }
  }

  // Last, so that a failure here can't keep blocks from being queued. Activating again
  // finishes it.
  await archiveOtherPlans(startDate)

  return { success: true }
})

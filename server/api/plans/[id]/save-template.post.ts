import { getRouterParam } from 'h3'
import { z } from 'zod'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { buildTemplateStructureWriteData } from '../../../utils/canonical-planned-workout-write'
import { weekFocus } from '../../../../app/utils/week-focus'

const TEMPLATE_TRANSACTION = { maxWait: 10_000, timeout: 60_000 }

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const userId = (session.user as any).id
  const planId = getRouterParam(event, 'id')
  const body = await readBody(event)
  const { name, description } = body

  if (!planId) {
    throw createError({ statusCode: 400, message: 'Plan ID required' })
  }

  if (!name) {
    throw createError({ statusCode: 400, message: 'Template name required' })
  }

  // 1. Fetch original plan with full hierarchy
  const plan = await (prisma as any).trainingPlan.findUnique({
    where: { id: planId },
    include: {
      blocks: {
        orderBy: { order: 'asc' },
        include: {
          weeks: {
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

  if (plan.userId !== userId) {
    throw createError({ statusCode: 403, message: 'Not authorized' })
  }

  const settingsByType = new Map<string, any>()
  for (const block of plan.blocks) {
    for (const week of block.weeks) {
      for (const workout of week.workouts) {
        const type = workout.type || 'Ride'
        if (!settingsByType.has(type)) {
          settingsByType.set(type, await sportSettingsRepository.getForActivityType(userId, type))
        }
      }
    }
  }

  const template = await (prisma as any).$transaction(async (tx: any) => {
    const createdTemplate = await tx.trainingPlan.create({
      data: {
        userId,
        name,
        description,
        isTemplate: true,
        visibility: 'PRIVATE',
        accessState: 'PRIVATE',
        slug: null,
        primarySport: plan.primarySport,
        sportSubtype: plan.sportSubtype,
        skillLevel: plan.skillLevel,
        planLanguage: plan.planLanguage,
        daysPerWeek: plan.daysPerWeek,
        weeklyVolumeBand: plan.weeklyVolumeBand,
        goalLabel: plan.goalLabel,
        equipmentTags: plan.equipmentTags || [],
        publicHeadline: plan.publicHeadline,
        publicDescription: plan.publicDescription,
        methodology: plan.methodology,
        whoItsFor: plan.whoItsFor,
        faq: plan.faq,
        extraContent: plan.extraContent,
        strategy: plan.strategy,
        status: 'ACTIVE'
      }
    })

    await tx.trainingPlan.update({
      where: { id: planId },
      data: { hasBeenSavedAsTemplate: true }
    })

    let globalWeekCounter = 1

    for (const block of plan.blocks) {
      const newBlock = await tx.trainingBlock.create({
        data: {
          trainingPlanId: createdTemplate.id,
          order: block.order,
          name: block.name,
          type: block.type,
          primaryFocus: block.primaryFocus,
          startDate: new Date(0), // Placeholder for templates
          durationWeeks: block.durationWeeks,
          recoveryWeekIndex: block.recoveryWeekIndex,
          progressionLogic: block.progressionLogic
        }
      })

      const sortedWeeks = [...block.weeks].sort((a, b) => a.weekNumber - b.weekNumber)

      for (const week of sortedWeeks) {
        const newWeek = await tx.trainingWeek.create({
          data: {
            blockId: newBlock.id,
            weekNumber: week.weekNumber,
            startDate: new Date(0), // Placeholder for templates
            endDate: new Date(0), // Placeholder for templates
            volumeTargetMinutes: week.volumeTargetMinutes,
            tssTarget: week.tssTarget,
            isRecovery: week.isRecovery,
            focus: weekFocus(week)
          }
        })

        for (const workout of week.workouts) {
          const settings = settingsByType.get(workout.type || 'Ride') || {}
          const structureFields = workout.structuredWorkout
            ? buildTemplateStructureWriteData({
                structure: workout.structuredWorkout,
                sportSettings: settings,
                preservePlannedDuration: workout.durationSec,
                syncStatus: 'LOCAL_ONLY',
                workoutType: workout.type
              }).data
            : {
                durationSec: workout.durationSec,
                tss: workout.tss,
                distanceMeters: workout.distanceMeters,
                workIntensity: workout.workIntensity
              }
          const workoutDate = new Date(workout.date)
          const jsDay = workoutDate.getUTCDay()
          const dayIndex = jsDay === 0 ? 6 : jsDay - 1

          await tx.plannedWorkout.create({
            data: {
              userId,
              trainingWeekId: newWeek.id,
              externalId: `tmpl_${createdTemplate.id}_${Math.random().toString(36).substr(2, 9)}`,
              date: new Date(dayIndex * 24 * 60 * 60 * 1000), // Keep for legacy compatibility
              dayIndex,
              weekIndex: globalWeekCounter,
              startTime: workout.startTime,
              title: workout.title,
              description: workout.description,
              type: workout.type,
              category: workout.category,
              ...structureFields,
              completionStatus: 'PENDING',
              managedBy: 'COACH_WATTS'
            }
          })
        }
        globalWeekCounter++
      }
    }

    return createdTemplate
    // One insert per workout: a season takes longer than the default five seconds.
  }, TEMPLATE_TRANSACTION)

  return {
    success: true,
    templateId: template.id
  }
})

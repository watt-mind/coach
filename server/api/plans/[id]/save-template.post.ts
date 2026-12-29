import { getRouterParam } from 'h3'
import { z } from 'zod'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { buildTemplateStructureWriteData } from '../../../utils/canonical-planned-workout-write'
import { toPrismaNullableJsonValue } from '../../../utils/prisma-json'
import { resolveSportLoadTargeting } from '../../../utils/sport-load-targeting'
import {
  copiedEnteredLoad,
  enteredLoadMark,
  findEditedSessionLoad,
  markHandSetLoad
} from '../../../utils/template-load'
import { hasUnratedSteps } from '../../../utils/structured-workout-persistence'
import { withIndoorFtp } from '../../../../shared/indoor-ftp'
import { weekFocus } from '../../../../app/utils/week-focus'

const TEMPLATE_TRANSACTION = { maxWait: 10_000, timeout: 60_000 }

/** The checked steps of a session. A load that the athlete entered stands over their estimate. */
function copyStructure(workout: any, sportSettings: any) {
  const { data } = buildTemplateStructureWriteData({
    structure: workout.structuredWorkout,
    sportSettings,
    preservePlannedDuration: workout.durationSec,
    syncStatus: 'LOCAL_ONLY',
    workoutType: workout.type
  })
  if (workout.distanceMeters != null) data.distanceMeters ??= workout.distanceMeters
  const targeting = {
    ...resolveSportLoadTargeting(withIndoorFtp(sportSettings, workout.type)),
    workoutType: workout.type
  }
  // These steps keep the rating of the author whose thresholds this athlete lacks.
  if (workout.tss && hasUnratedSteps(workout.structuredWorkout, targeting)) {
    const { loadRating } = workout.structuredWorkout
    return {
      ...data,
      tss: workout.tss,
      workIntensity: workout.workIntensity ?? data.workIntensity,
      ...(loadRating && {
        structuredWorkout: { ...(data.structuredWorkout as object), loadRating }
      })
    }
  }
  const load = findEditedSessionLoad(workout, data.structuredWorkout, targeting, 'keep')
  // Steps without a load of their own do not replace a planned one.
  if (load === null) return { ...data, tss: data.tss ?? workout.tss }
  return {
    ...data,
    tss: load,
    structuredWorkout: markHandSetLoad(data.structuredWorkout, true)
  }
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const userId = (session.user as any).id
  const planId = getRouterParam(event, 'id')
  const body = (await readBody(event)) ?? {}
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
        coachNotes: plan.coachNotes,
        athleteNotes: plan.athleteNotes,
        difficulty: plan.difficulty,
        strategy: plan.strategy,
        recoveryRhythm: plan.recoveryRhythm,
        activityTypes: toPrismaNullableJsonValue(plan.activityTypes),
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
            ? copyStructure(workout, settings)
            : {
                syncStatus: 'LOCAL_ONLY',
                durationSec: workout.durationSec,
                tss: workout.tss,
                distanceMeters: workout.distanceMeters,
                workIntensity: workout.workIntensity
              }
          const enteredLoad = copiedEnteredLoad(workout)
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
              ...(enteredLoad !== undefined && { rawJson: enteredLoadMark(enteredLoad) }),
              fuelingStrategy: workout.fuelingStrategy,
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

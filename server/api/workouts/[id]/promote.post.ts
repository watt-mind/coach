import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { findDuplicateGroup, hideBehind } from '../../../utils/duplicate-group'
import { promotedPlan } from '../../../utils/duplicate-promotion'
import { findOwnEntries, mergeRecord, releaseTakenPlan } from '../../../utils/merge-record'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../utils/user-lock'
import {
  completeLinkedPlan,
  resetPlanWithoutActivities
} from '../../../utils/planned-workout-linking'
import { discardPlanAdherence } from '../../../utils/outdated-adherence'
import { workoutRepository } from '../../../utils/repositories/workoutRepository'
import { queueUnsupportedRecords } from '../../../utils/merged-records'
import { refreshCompletedDays } from '../../../utils/nutrition/refresh-stored-fueling'
import { pbDetectionService } from '../../../utils/services/pbDetectionService'
import { thresholdDetectionService } from '../../../utils/services/thresholdDetectionService'
import { recalculateStressAfterDate } from '../../../utils/calculate-workout-stress'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Promote workout',
    description:
      'Promotes a duplicate workout to be the primary version, swapping roles with the current primary.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' }
              }
            }
          }
        }
      },
      400: { description: 'Workout is not a duplicate' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const userId = (session.user as any).id
  try {
    const promoted = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)

      // Fetch the workout to be promoted
      const workoutToPromote = await tx.workout.findFirst({
        where: {
          id,
          userId
        }
      })

      if (!workoutToPromote) {
        throw createError({ statusCode: 404, message: 'Workout not found' })
      }

      if (!workoutToPromote.isDuplicate || !workoutToPromote.duplicateOf) {
        throw createError({
          statusCode: 400,
          message: 'This workout is not a duplicate and cannot be promoted'
        })
      }

      const oldPrimaryId = workoutToPromote.duplicateOf

      // Fetch the current primary workout, which older merges can have left further up the links
      let oldPrimaryWorkout = await tx.workout.findFirst({
        where: {
          id: oldPrimaryId,
          userId
        }
      })
      const seen = new Set([id, oldPrimaryId])
      while (oldPrimaryWorkout?.isDuplicate && oldPrimaryWorkout.duplicateOf) {
        if (seen.has(oldPrimaryWorkout.duplicateOf)) break
        seen.add(oldPrimaryWorkout.duplicateOf)
        oldPrimaryWorkout = await tx.workout.findFirst({
          where: { id: oldPrimaryWorkout.duplicateOf, userId }
        })
      }

      if (!oldPrimaryWorkout) {
        throw createError({
          statusCode: 404,
          message: 'Primary workout not found'
        })
      }

      // 1. Update the new primary (the one being promoted)
      const group = await findDuplicateGroup(tx, userId, [id, oldPrimaryId])
      const groupIds = group.map((workout) => workout.id)
      Object.assign(
        workoutToPromote,
        await releaseTakenPlan(tx, userId, workoutToPromote, groupIds)
      )
      const link = promotedPlan(workoutToPromote, oldPrimaryWorkout)
      const isPlanTaken = link.plannedWorkoutId !== workoutToPromote.plannedWorkoutId
      const ownEntries = findOwnEntries(
        workoutToPromote,
        [oldPrimaryWorkout],
        link.manuallyEditedFields ?? workoutToPromote.manuallyEditedFields
      )
      const record = mergeRecord(workoutToPromote, link, {
        plan: isPlanTaken ? oldPrimaryWorkout : undefined,
        entries: ownEntries.donors
      })

      await tx.workout.update({
        where: { id },
        data: {
          isDuplicate: false,
          duplicateOf: null,
          ...link,
          ...ownEntries.data,
          ...record
        }
      })
      await completeLinkedPlan(tx, link.plannedWorkoutId)

      // 2. Hide the whole group behind it: the old primary, its other copies and anything
      // they are linked to
      const clearedMarker = await hideBehind(tx, userId, id, groupIds)
      // What was worked out against its own plan says nothing about the one it took over
      if (isPlanTaken && workoutToPromote.plannedWorkoutId) {
        await resetPlanWithoutActivities(tx, workoutToPromote.plannedWorkoutId)
        await discardPlanAdherence(id, tx)
        await workoutRepository.markAnalysisOutdated(id, undefined, tx)
      }
      if (ownEntries.isAnalyzed) await workoutRepository.markAnalysisOutdated(id, undefined, tx)
      return {
        workoutToPromote,
        oldPrimaryWorkout,
        groupDates: group.map((workout) => workout.date),
        clearedMarker
      }
    }, USER_LOCK_TRANSACTION)
    const { workoutToPromote, oldPrimaryWorkout, groupDates, clearedMarker } = promoted

    await refreshCompletedDays(userId, groupDates, 'WorkoutPromote')

    let isChecked = true
    await pbDetectionService.detectPBs(id).catch((error) => {
      isChecked = false
      console.error('[WorkoutPromote] Failed to check personal bests:', error)
    })
    await queueUnsupportedRecords(userId, id, isChecked ? clearedMarker : undefined)
    await thresholdDetectionService.replaceHiddenRecommendations(userId, id)

    try {
      const earliestDate =
        workoutToPromote.date < oldPrimaryWorkout.date
          ? workoutToPromote.date
          : oldPrimaryWorkout.date
      await recalculateStressAfterDate(userId, earliestDate)
    } catch (err) {
      console.error('[WorkoutPromote] Failed to recalculate training load:', err)
    }

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: id,
      reason: 'updated'
    })

    return { success: true }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error promoting workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to promote workout'
    })
  }
})

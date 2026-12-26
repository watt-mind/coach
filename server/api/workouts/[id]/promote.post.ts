import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { findDuplicateGroup, hideBehind } from '../../../utils/duplicate-group'
import { completeLinkedPlan } from '../../../utils/planned-workout-linking'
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

  // Fetch the workout to be promoted
  const userId = (session.user as any).id
  const workoutToPromote = await prisma.workout.findFirst({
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
  let oldPrimaryWorkout = await prisma.workout.findFirst({
    where: {
      id: oldPrimaryId,
      userId
    }
  })
  const seen = new Set([id, oldPrimaryId])
  while (oldPrimaryWorkout?.isDuplicate && oldPrimaryWorkout.duplicateOf) {
    if (seen.has(oldPrimaryWorkout.duplicateOf)) break
    seen.add(oldPrimaryWorkout.duplicateOf)
    oldPrimaryWorkout = await prisma.workout.findFirst({
      where: { id: oldPrimaryWorkout.duplicateOf, userId }
    })
  }

  if (!oldPrimaryWorkout) {
    throw createError({
      statusCode: 404,
      message: 'Primary workout not found'
    })
  }

  try {
    const groupDates = await prisma.$transaction(async (tx) => {
      // 1. Update the new primary (the one being promoted)
      // If it doesn't have a planned workout link but the old one did, take it. Its own link does
      // not count once the athlete unlinked the activity.
      const plannedWorkoutId =
        (!workoutToPromote.autoLinkDisabledAt && workoutToPromote.plannedWorkoutId) ||
        oldPrimaryWorkout.plannedWorkoutId

      await tx.workout.update({
        where: { id },
        data: {
          isDuplicate: false,
          duplicateOf: null,
          plannedWorkoutId
        }
      })
      await completeLinkedPlan(tx, plannedWorkoutId)

      // 2. Hide the whole group behind it: the old primary, its other copies and anything
      // they are linked to
      const group = await findDuplicateGroup(tx, userId, [id, oldPrimaryId])
      await hideBehind(
        tx,
        userId,
        id,
        group.map((workout) => workout.id)
      )
      return group.map((workout) => workout.date)
    })

    await refreshCompletedDays(userId, groupDates, 'WorkoutPromote')

    await pbDetectionService.detectPBs(id).catch((error) => {
      console.error('[WorkoutPromote] Failed to check personal bests:', error)
    })
    await queueUnsupportedRecords(userId, id)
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
  } catch (error) {
    console.error('Error promoting workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to promote workout'
    })
  }
})

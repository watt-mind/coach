import { z } from 'zod'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { publishActivityEvent } from '../../utils/activity-realtime'
import { findDuplicateGroup, hideBehind } from '../../utils/duplicate-group'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'
import { transferredPlanEdits } from '../../utils/workout-edits'
import { discardResultsOfOldLoad } from '../../utils/workout-analysis-result'
import { findOwnEntries, mergeRecord, releaseTakenPlan } from '../../utils/merge-record'
import { completeLinkedPlan } from '../../utils/planned-workout-linking'
import { queueUnsupportedRecords } from '../../utils/merged-records'
import { refreshCompletedDays } from '../../utils/nutrition/refresh-stored-fueling'
import { findCorrectedLoad } from '../../utils/services/deduplicationService'
import { hasEditedTss } from '../../../shared/training-load'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { pbDetectionService } from '../../utils/services/pbDetectionService'
import { thresholdDetectionService } from '../../utils/services/thresholdDetectionService'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Merge workouts',
    description: 'Manually merges two workouts, marking one as a duplicate of the other.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['primaryWorkoutId', 'secondaryWorkoutId'],
            properties: {
              primaryWorkoutId: { type: 'string' },
              secondaryWorkoutId: { type: 'string' }
            }
          }
        }
      }
    },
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
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workouts not found' }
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

  const body = (await readBody(event)) ?? {}
  const { primaryWorkoutId, secondaryWorkoutId } = body

  if (!primaryWorkoutId || !secondaryWorkoutId) {
    throw createError({
      statusCode: 400,
      message: 'Both primaryWorkoutId and secondaryWorkoutId are required'
    })
  }

  const userId: string = (session.user as any).id

  // Logic:
  // 1. Mark secondary as duplicate of primary
  // 2. Transfer plannedWorkoutId if primary doesn't have one but secondary does
  // 3. Ensure primary is not marked as duplicate

  try {
    const merged = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const workouts = await tx.workout.findMany({
        where: { id: { in: [primaryWorkoutId, secondaryWorkoutId] }, userId }
      })
      const primaryWorkout = workouts.find((w) => w.id === primaryWorkoutId)
      const secondaryWorkout = workouts.find((w) => w.id === secondaryWorkoutId)
      if (workouts.length !== 2 || !primaryWorkout || !secondaryWorkout) {
        throw createError({
          statusCode: 404,
          message: 'One or both workouts not found or access denied'
        })
      }

      // Read before the links change below, so that no side of an earlier merge is lost
      const copies = await findDuplicateGroup(tx, userId, [primaryWorkoutId, secondaryWorkoutId])

      for (const workout of workouts.filter((w) => w.isDuplicate)) {
        const copyIds = copies.map((w) => w.id)
        Object.assign(workout, await releaseTakenPlan(tx, userId, workout, copyIds))
      }

      // If primary needs a planned workout link, take the one of a visible workout first: the plan
      // of a hidden copy may be open again
      const linked = copies.filter((w) => !w.isDuplicate && w.plannedWorkoutId)
      const donor = linked.find((w) => w.id === secondaryWorkoutId) ?? linked[0] ?? secondaryWorkout
      const copiedPlanId = donor.plannedWorkoutId
      const copiesPlan = !primaryWorkout.plannedWorkoutId && Boolean(copiedPlanId)
      const planEdits = copiesPlan
        ? transferredPlanEdits(
            primaryWorkout.manuallyEditedFields,
            Boolean(donor.manuallyEditedFields?.includes('plannedWorkoutId'))
          )
        : {}
      if (copiesPlan) {
        await tx.workout.update({
          where: { id: primaryWorkoutId },
          data: { plannedWorkoutId: copiedPlanId, ...planEdits }
        })
      }

      // An unlink of either copy applies to both, unless the merged activity has a plan
      const autoLinkDisabledAt =
        primaryWorkout.plannedWorkoutId || copiedPlanId
          ? null
          : (primaryWorkout.autoLinkDisabledAt ?? secondaryWorkout.autoLinkDisabledAt)

      await tx.workout.update({
        where: { id: secondaryWorkoutId },
        data: { autoLinkDisabledAt }
      })

      // Merging by hand lifts an earlier separation of these activities and their copies
      const copyIds = new Set(copies.map((w) => w.id))
      for (const copy of copies) {
        const separatedFromIds = copy.separatedFromIds.filter((id) => !copyIds.has(id))
        if (separatedFromIds.length === copy.separatedFromIds.length) continue
        await tx.workout.update({
          where: { id: copy.id },
          data: { separatedFromIds: { set: separatedFromIds } }
        })
      }

      // The secondary is the copy the athlete chose, so its corrected load comes first
      const others = copies
        .filter((w) => w.id !== primaryWorkoutId)
        .sort((a, b) => Number(b.id === secondaryWorkoutId) - Number(a.id === secondaryWorkoutId))
      const correctedLoad = findCorrectedLoad(
        { ...(copies.find((w) => w.id === primaryWorkoutId) ?? primaryWorkout), ...planEdits },
        others
      )

      const ownEntries = findOwnEntries(
        primaryWorkout,
        others,
        correctedLoad?.manuallyEditedFields ??
          planEdits.manuallyEditedFields ??
          primaryWorkout.manuallyEditedFields
      )

      const record = mergeRecord(
        primaryWorkout,
        {
          ...(copiesPlan && { plannedWorkoutId: copiedPlanId, ...planEdits }),
          ...correctedLoad
        },
        {
          load: others.find(
            (w) => !w.isDuplicate && w.tss === correctedLoad?.tss && hasEditedTss(w)
          ),
          plan: copiesPlan ? donor : undefined,
          entries: ownEntries.donors
        }
      )

      // Ensure primary is NOT a duplicate (in case it was previously)
      await tx.workout.update({
        where: { id: primaryWorkoutId },
        data: {
          isDuplicate: false,
          duplicateOf: null,
          autoLinkDisabledAt,
          ...correctedLoad,
          ...ownEntries.data,
          ...record
        }
      })
      await discardResultsOfOldLoad(primaryWorkout, correctedLoad, tx)
      if (ownEntries.isAnalyzed) {
        await workoutRepository.markAnalysisOutdated(primaryWorkoutId, undefined, tx)
      }
      await completeLinkedPlan(tx, primaryWorkout.plannedWorkoutId || copiedPlanId)

      // Mark the secondary as duplicate. Copies of either side must not stay behind a workout that
      // is now hidden.
      const clearedMarker = await hideBehind(tx, userId, primaryWorkoutId, [...copyIds])
      return {
        primaryWorkout,
        secondaryWorkout,
        mergedDates: copies.map((w) => w.date),
        clearedMarker
      }
    }, USER_LOCK_TRANSACTION)
    const { primaryWorkout, secondaryWorkout, mergedDates, clearedMarker } = merged

    await refreshCompletedDays(userId, mergedDates, 'WorkoutMerge')

    let isChecked = true
    await pbDetectionService.detectPBs(primaryWorkoutId).catch((error) => {
      isChecked = false
      console.error('[WorkoutMerge] Failed to check personal bests:', error)
    })
    await queueUnsupportedRecords(userId, primaryWorkoutId, isChecked ? clearedMarker : undefined)
    await thresholdDetectionService.replaceHiddenRecommendations(userId, primaryWorkoutId)

    // Recalculate stress scores for the user after the earliest workout date in the merge
    const earliestDate =
      primaryWorkout.date < secondaryWorkout.date ? primaryWorkout.date : secondaryWorkout.date
    await recalculateStressAfterDate(userId, earliestDate)

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: primaryWorkoutId,
      reason: 'updated'
    })

    return { success: true }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error merging workouts:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to merge workouts'
    })
  }
})

import type { PlannedWorkout, Workout } from '@prisma/client'
import { createError } from 'h3'
import { getUserTimezone } from '../date'
import { prisma } from '../db'
import { assertExpectedLink } from '../expected-link'
import { isNutritionTrackingEnabled } from '../nutrition/feature'
import { refreshReopenedPlanDay } from '../nutrition/refresh-stored-fueling'
import { assertSessionAction } from '../planned-session-action'
import {
  assertSameDayAsPlan,
  findVisibleWorkout,
  linkWorkoutToPlannedWorkout,
  publishLinkEvents,
  unlinkFromPlan
} from '../planned-workout-linking'
import { runSerializable } from '../serializable-transaction'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { markAnalysesOutdatedByPlan } from '../workout-analysis-result'
import { metabolicService } from './metabolicService'

/** Gets both sides of a link as they are stored under the lock. When it throws, nothing changes. */
type AssertCurrentLink = (link: { workout: Workout; plannedWorkout: PlannedWorkout | null }) => void

/** Links a completed workout to the planned session of its day, which is completed by that. */
export async function linkWorkoutForUser(
  userId: string,
  workoutId: string,
  plannedWorkoutId: string,
  expected: Parameters<typeof assertExpectedLink>[2] = {},
  assertCurrent?: AssertCurrentLink
) {
  // Verify ownership
  const [workout, plannedWorkout] = await Promise.all([
    prisma.workout.findFirst({
      where: {
        id: workoutId,
        userId
      }
    }),
    prisma.plannedWorkout.findFirst({
      where: {
        id: plannedWorkoutId,
        userId
      }
    })
  ])

  if (!workout || !plannedWorkout) {
    throw createError({
      statusCode: 404,
      message: 'Workout or planned workout not found'
    })
  }

  const timezone = await getUserTimezone(userId)
  if (!workout.isDuplicate) assertSameDayAsPlan(workout, plannedWorkout, timezone)

  try {
    const { linkedWorkout, reopenedPlanId } = await runSerializable(async (tx) => {
      await lockUser(tx, userId)
      // Serializable isolation prevents concurrent relinks from committing a
      // reconciliation based on an obsolete link or remaining-link count.
      const [selected, currentPlan] = await Promise.all([
        tx.workout.findFirst({ where: { id: workoutId, userId } }),
        tx.plannedWorkout.findFirst({ where: { id: plannedWorkoutId, userId } })
      ])
      if (!selected || !currentPlan) {
        throw createError({ statusCode: 404, message: 'Workout or planned workout not found' })
      }
      assertCurrent?.({ workout: selected, plannedWorkout: currentPlan })
      const currentWorkout = await findVisibleWorkout(tx, selected)
      assertSessionAction(currentPlan)
      assertSameDayAsPlan(currentWorkout, currentPlan, timezone)
      assertExpectedLink(currentWorkout.plannedWorkoutId, plannedWorkoutId, expected)
      await linkWorkoutToPlannedWorkout(tx, currentWorkout, plannedWorkoutId)
      // An analysis from before the first link says nothing about another plan
      return {
        linkedWorkout: currentWorkout,
        reopenedPlanId:
          currentWorkout.plannedWorkoutId !== plannedWorkoutId
            ? currentWorkout.plannedWorkoutId
            : null
      }
    })
    if (reopenedPlanId) await markAnalysesOutdatedByPlan([linkedWorkout.id])

    // REACTIVE: Trigger fueling plan update for the workout date
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, linkedWorkout.date)
        // The plan it left can lie on another local day, as after a change of time zone
        if (reopenedPlanId) {
          await refreshReopenedPlanDay(userId, reopenedPlanId, linkedWorkout.date, 'WorkoutLink')
        }
      }
    } catch (err) {
      console.error('[WorkoutLink] Failed to trigger regeneration:', err)
    }

    await publishLinkEvents(userId, linkedWorkout.id, plannedWorkoutId)

    return { success: true }
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode) throw error
    console.error('Error linking workouts:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to link workouts'
    })
  }
}

/** Takes a completed workout off its planned session, which is open again unless another one is on it. */
export async function unlinkWorkoutForUser(
  userId: string,
  workoutId: string,
  expectedPlanId?: string,
  assertCurrent?: AssertCurrentLink
) {
  // Fetch the workout to get the plannedWorkoutId
  const workout = await prisma.workout.findFirst({
    where: {
      id: workoutId,
      userId
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  if (!workout.plannedWorkoutId) {
    // Already unlinked or never linked, just return success
    return { success: true }
  }

  try {
    const unlinked = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      // The link may have changed since the check above, and must not change until the commit
      await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = ${workoutId} FOR UPDATE`
      const current = await tx.workout.findFirst({ where: { id: workoutId, userId } })
      if (current && assertCurrent) assertCurrent({ workout: current, plannedWorkout: null })
      const plannedWorkoutId = current?.plannedWorkoutId
      if (!plannedWorkoutId) return null
      if (expectedPlanId && expectedPlanId !== plannedWorkoutId) {
        throw createError({
          statusCode: 409,
          message: 'This activity is now linked to another planned workout. Nothing was unlinked.'
        })
      }
      return { plannedWorkoutId, ids: await unlinkFromPlan(tx, current, plannedWorkoutId) }
    }, USER_LOCK_TRANSACTION)
    if (!unlinked) return { success: true }
    await markAnalysesOutdatedByPlan(unlinked.ids)

    // REACTIVE: Trigger fueling plan update for the workout date
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
        await refreshReopenedPlanDay(
          userId,
          unlinked.plannedWorkoutId,
          workout.date,
          'WorkoutUnlink'
        )
      }
    } catch (err) {
      console.error('[WorkoutUnlink] Failed to trigger regeneration:', err)
    }

    await publishLinkEvents(userId, workoutId, unlinked.plannedWorkoutId)

    return { success: true }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('Error unlinking workouts:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to unlink workouts'
    })
  }
}

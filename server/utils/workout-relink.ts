import { createError } from 'h3'
import { prisma } from './db'
import { refreshReopenedPlanDay } from './nutrition/refresh-stored-fueling'
import { isNutritionTrackingEnabled } from './nutrition/feature'
import { assertSessionAction } from './planned-session-action'
import {
  findVisibleWorkout,
  linkWorkoutToPlannedWorkout,
  publishLinkEvents,
  unlinkFromPlan
} from './planned-workout-linking'
import { runSerializable } from './serializable-transaction'
import { lockUser } from './user-lock'
import { markAnalysesOutdatedByPlan } from './workout-analysis-result'

/**
 * Gives a saved activity the plan that a correction of its entry names, or none with null. The plan
 * it had is planned again when no other activity completes it. `checkPlan` throws when the activity
 * does not belong to the plan. The caller refreshes the fueling of the activity's own day.
 */
export async function relinkCorrectedWorkout(
  userId: string,
  workoutId: string,
  plannedWorkoutId: string | null,
  checkPlan: (plan: { date: Date }) => void
) {
  const changed = await runSerializable(async (tx) => {
    await lockUser(tx, userId)
    const selected = await tx.workout.findFirst({ where: { id: workoutId, userId } })
    if (!selected) throw createError({ statusCode: 404, message: 'Workout not found' })
    const workout = await findVisibleWorkout(tx, selected)
    const previousPlanId = workout.plannedWorkoutId
    if (previousPlanId === plannedWorkoutId) return null

    if (plannedWorkoutId) {
      const plan = await tx.plannedWorkout.findFirst({ where: { id: plannedWorkoutId, userId } })
      if (!plan) throw createError({ statusCode: 404, message: 'Planned workout not found' })
      assertSessionAction(plan)
      checkPlan(plan)
      await linkWorkoutToPlannedWorkout(tx, workout, plannedWorkoutId)
      return { workout, previousPlanId, ids: [workout.id] }
    }
    return { workout, previousPlanId, ids: await unlinkFromPlan(tx, workout, previousPlanId!) }
  })
  if (!changed) return

  const { workout, previousPlanId, ids } = changed
  if (previousPlanId) {
    await markAnalysesOutdatedByPlan(ids)
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await refreshReopenedPlanDay(userId, previousPlanId, workout.date, 'ManualWorkoutRelink')
      }
    } catch (error) {
      console.error('[ManualWorkoutRelink] Failed to refresh the fueling plans:', error)
    }
  }
  for (const planId of [previousPlanId, plannedWorkoutId]) {
    if (planId) await publishLinkEvents(userId, workout.id, planId)
  }
}

/** What a manual entry shows that is worked out or changed after it was saved. */
export async function readSettledEntry(workoutId: string) {
  return prisma.workout.findUnique({
    where: { id: workoutId },
    select: { tss: true, tssEstimate: true, plannedWorkoutId: true, aiAnalysisStatus: true }
  })
}

import type { Prisma } from '@prisma/client'
import { resetPlanWithoutActivities } from './planned-workout-linking'
import { pbDetectionService } from './services/pbDetectionService'
import { CHOSEN_COPY } from './workout-edits'

/**
 * The given workouts with every workout joined to them by a duplicate link, in either direction
 * and at any depth.
 */
export async function findDuplicateGroup(
  tx: Prisma.TransactionClient,
  userId: string,
  workoutIds: string[]
) {
  const ids = new Set(workoutIds)
  for (;;) {
    const known = [...ids]
    const workouts = await tx.workout.findMany({
      where: { userId, OR: [{ id: { in: known } }, { duplicateOf: { in: known } }] },
      select: {
        id: true,
        createdAt: true,
        date: true,
        isDuplicate: true,
        duplicateOf: true,
        plannedWorkoutId: true,
        separatedFromIds: true,
        source: true,
        type: true,
        durationSec: true,
        distanceMeters: true,
        tss: true,
        tssEstimate: true,
        trainingLoad: true,
        title: true,
        description: true,
        rpe: true,
        sessionRpe: true,
        feel: true,
        notes: true,
        notesUpdatedAt: true,
        manuallyEditedFields: true,
        customMetrics: true
      }
    })
    for (const workout of workouts) {
      ids.add(workout.id)
      if (workout.duplicateOf) ids.add(workout.duplicateOf)
    }
    if (ids.size === known.length) return workouts
  }
}

/**
 * Hides every other workout of the group behind the primary, which the athlete chose, and moves
 * their records to it. A sync keeps that choice until the next one. Plans
 * that only a hidden workout had completed are planned again, so link the primary before. The
 * primary may not have the efforts of the records, so these are due for a check: pass the returned
 * marker to `queueUnsupportedRecords` after the commit.
 */
export async function hideBehind(
  tx: Prisma.TransactionClient,
  userId: string,
  primaryId: string,
  groupIds: string[]
) {
  const others = groupIds.filter((id) => id !== primaryId)
  const visible = await tx.workout.findMany({
    where: { userId, id: { in: others }, isDuplicate: false },
    select: { plannedWorkoutId: true }
  })
  await tx.workout.updateMany({
    where: { userId, id: { in: others } },
    data: { isDuplicate: true, duplicateOf: primaryId }
  })
  const members = await tx.workout.findMany({
    where: { userId, id: { in: [primaryId, ...others] } },
    select: { id: true, manuallyEditedFields: true }
  })
  for (const { id, manuallyEditedFields } of members) {
    const fields = manuallyEditedFields ?? []
    if (fields.includes(CHOSEN_COPY) === (id === primaryId)) continue
    await tx.workout.update({
      where: { id },
      data: {
        manuallyEditedFields:
          id === primaryId ? [...fields, CHOSEN_COPY] : fields.filter((f) => f !== CHOSEN_COPY)
      }
    })
  }
  await tx.personalBest.updateMany({
    where: { userId, workoutId: { in: others } },
    data: { workoutId: primaryId }
  })
  const plannedWorkoutIds = new Set(visible.map((workout) => workout.plannedWorkoutId))
  for (const plannedWorkoutId of [...plannedWorkoutIds].sort()) {
    await resetPlanWithoutActivities(tx, plannedWorkoutId)
  }
  return await pbDetectionService.clearBackfillMarker(userId, tx)
}

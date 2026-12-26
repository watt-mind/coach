import type { Prisma, Workout } from '@prisma/client'
import { attachStreamsToWorkouts } from './repositories/workoutStreamRepository'
import { completeLinkedPlan } from './planned-workout-linking'
import { deduplicationService, findStoredPrimary } from './services/deduplicationService'
import { transferredPlanEdits } from './workout-edits'

type PlanLink = Pick<Workout, 'plannedWorkoutId' | 'manuallyEditedFields'>

export function promotedPlan(survivor: PlanLink, previous: PlanLink) {
  const manualPlan = (copy: PlanLink) =>
    copy.manuallyEditedFields?.includes('plannedWorkoutId') ? copy.plannedWorkoutId : null
  const manualId = manualPlan(previous) ?? manualPlan(survivor)
  return {
    plannedWorkoutId: manualId ?? survivor.plannedWorkoutId ?? previous.plannedWorkoutId,
    ...transferredPlanEdits(survivor.manuallyEditedFields, Boolean(manualId))
  }
}

/**
 * Before a visible workout is deleted, make its most complete copy visible in its place and link
 * the other copies to that one. A hidden workout can have copies of its own (CW-1397): these stay
 * hidden behind the visible workout at the end of its links. Where there is none, as in older data,
 * the best of them becomes visible. Returns the earliest date whose training load changes, or null
 * when it stays the same.
 */
export async function promoteBestDuplicate(
  tx: Prisma.TransactionClient,
  workout: PlanLink & {
    id: string
    userId: string
    date: Date
    isDuplicate: boolean
  }
): Promise<Date | null> {
  const { userId } = workout
  if (workout.isDuplicate) {
    // Deleting it would clear their link, and then nothing would show them again.
    const primaryId = await findStoredPrimary(tx, workout.id)
    if (primaryId) {
      await tx.workout.updateMany({
        where: { userId, duplicateOf: workout.id },
        data: { duplicateOf: primaryId }
      })
      return null
    }
  }

  const duplicates = await tx.workout.findMany({
    where: { userId, duplicateOf: workout.id },
    include: { exercises: true }
  })
  const hydrated = duplicates.length
    ? await attachStreamsToWorkouts(duplicates, { fields: [] })
    : []
  const ranked = deduplicationService.rankCopies(hydrated)
  const survivor = ranked[0]
  if (!survivor) return workout.isDuplicate ? null : workout.date

  const link = promotedPlan(survivor, workout)
  await tx.workout.update({
    where: { id: survivor.id, userId },
    data: {
      isDuplicate: false,
      duplicateOf: null,
      ...link
    }
  })
  await completeLinkedPlan(tx, link.plannedWorkoutId)
  await tx.workout.updateMany({
    where: { userId, id: { in: ranked.slice(1).map((copy) => copy.id) } },
    data: { isDuplicate: true, duplicateOf: survivor.id }
  })
  return survivor.date < workout.date ? survivor.date : workout.date
}

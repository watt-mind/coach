import type { Prisma, Workout } from '@prisma/client'
import { attachStreamsToWorkouts } from './repositories/workoutStreamRepository'
import { completeLinkedPlan } from './planned-workout-linking'
import { deduplicationService } from './services/deduplicationService'
import { transferredPlanEdits } from './workout-edits'

type PlanLink = Pick<Workout, 'plannedWorkoutId' | 'manuallyEditedFields'>

export function promotedPlan(survivor: PlanLink, previous: PlanLink) {
  const plannedWorkoutId = survivor.plannedWorkoutId || previous.plannedWorkoutId
  const manual = Boolean(
    plannedWorkoutId &&
    [survivor, previous].some(
      (copy) =>
        copy.plannedWorkoutId === plannedWorkoutId &&
        copy.manuallyEditedFields?.includes('plannedWorkoutId')
    )
  )
  return { plannedWorkoutId, ...transferredPlanEdits(survivor.manuallyEditedFields, manual) }
}

/**
 * Before a visible workout is deleted, make its most complete copy visible in its place and link
 * the other copies to that one. Returns the earliest date whose training load changes, or null
 * for a hidden workout, which counts for nothing.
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
  if (workout.isDuplicate) return null

  const { userId } = workout
  const duplicates = await tx.workout.findMany({
    where: { userId, duplicateOf: workout.id },
    include: { exercises: true }
  })
  const hydrated = duplicates.length
    ? await attachStreamsToWorkouts(duplicates, { fields: [] })
    : []
  const ranked = deduplicationService.rankCopies(hydrated)
  const survivor = ranked[0]
  if (!survivor) return workout.date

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

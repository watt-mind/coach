import type { Prisma } from '@prisma/client'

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
      select: { id: true, duplicateOf: true, plannedWorkoutId: true, separatedFromIds: true }
    })
    for (const workout of workouts) {
      ids.add(workout.id)
      if (workout.duplicateOf) ids.add(workout.duplicateOf)
    }
    if (ids.size === known.length) return workouts
  }
}

/** Hides every other workout of the group behind the primary and moves their records to it. */
export async function hideBehind(
  tx: Prisma.TransactionClient,
  userId: string,
  primaryId: string,
  groupIds: string[]
) {
  const others = groupIds.filter((id) => id !== primaryId)
  await tx.workout.updateMany({
    where: { userId, id: { in: others } },
    data: { isDuplicate: true, duplicateOf: primaryId }
  })
  await tx.personalBest.updateMany({
    where: { userId, workoutId: { in: others } },
    data: { workoutId: primaryId }
  })
}

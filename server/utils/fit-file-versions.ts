import { prisma } from './db'

/**
 * Which file a workout holds when several arrive for it:
 *
 * - The file that was accepted last wins, in whatever order the imports run. `createdAt` is the time
 *   of the latest acceptance: sending an identical file again accepts it again.
 * - A file is linked to its workout exactly while the workout holds its data. An import releases the
 *   linked file before it changes anything and links its own one after everything is saved.
 *
 * Imports call this inside the import lock of the workout. Uploads don't hold the lock, so every
 * step here is a single conditional write.
 */

/** Makes a stored file the latest one. False when an import removed or, given `workoutId`, released it. */
export async function acceptFitFileAgain(id: string, workoutId?: string): Promise<boolean> {
  const { count } = await prisma.fitFile.updateMany({
    where: { id, ...(workoutId ? { workoutId } : {}) },
    data: { createdAt: new Date() }
  })
  return count > 0
}

/** Releases the workout's file for this one. Null when the workout holds one accepted later. */
export async function releaseOlderFitFile(
  workoutId: string,
  file: { id: string; createdAt: Date }
): Promise<{ releasedId: string | null } | null> {
  const linked = await prisma.fitFile.findUnique({ where: { workoutId }, select: { id: true } })
  if (!linked || linked.id === file.id) return { releasedId: null }
  const { count } = await prisma.fitFile.updateMany({
    where: { id: linked.id, workoutId, createdAt: { lte: file.createdAt } },
    data: { workoutId: null }
  })
  return count > 0 ? { releasedId: linked.id } : null
}

/** Removes a file that a later one replaced, unless it was accepted again since `acceptedUntil`. */
export async function removeReplacedFitFile(id: string, acceptedUntil: Date): Promise<void> {
  await prisma.fitFile.deleteMany({
    where: { id, workoutId: null, createdAt: { lte: acceptedUntil } }
  })
}

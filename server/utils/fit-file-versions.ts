import type { Prisma } from '@prisma/client'
import { prisma } from './db'

/**
 * Which file a workout holds when several arrive for it:
 *
 * - The file that was accepted last wins, in whatever order the imports run. `createdAt` is the time
 *   of the latest acceptance: sending an identical file again accepts it again.
 * - A file is linked to its workout exactly while the workout holds its data. The one exception is a
 *   file that an import is replacing: it stays linked until the new data is saved, so that a repeated
 *   run finds it again, and its `createdAt` says that it doesn't count anymore.
 * - A file that holds no usable activity stays without a workout, with a `createdAt` that says so.
 *
 * Imports call this inside the import lock of the workout. Uploads don't hold the lock, so every
 * step here is a single conditional write.
 */

/** Older than every acceptance. */
const BEING_REPLACED = new Date(0)

/** The import refused the file. Accepting it again replaces this. */
const REJECTED = new Date(1)

/** Whether the import found nothing to use in the file. */
export function isRejectedFitFile(file: { workoutId: string | null; createdAt: Date }): boolean {
  return !file.workoutId && file.createdAt.getTime() === REJECTED.getTime()
}

/** Keeps that a file can't be imported, unless it was accepted again since `acceptedUntil`. */
export async function markFitFileRejected(id: string, acceptedUntil: Date): Promise<void> {
  await prisma.fitFile.updateMany({
    where: { id, workoutId: null, createdAt: { lte: acceptedUntil } },
    data: { createdAt: REJECTED }
  })
}

/** Whether the workout holds all the data of its linked file. */
export function isCurrentFitFile(file: { createdAt: Date } | null | undefined): boolean {
  return Boolean(file && file.createdAt.getTime() > BEING_REPLACED.getTime())
}

/**
 * Makes a stored file the latest one. False when an import removed it or, given `workoutId`, has
 * begun to replace it.
 */
export async function acceptFitFileAgain(
  id: string,
  workoutId?: string,
  tx: Prisma.TransactionClient = prisma
): Promise<boolean> {
  const { count } = await tx.fitFile.updateMany({
    where: { id, ...(workoutId ? { workoutId, createdAt: { gt: BEING_REPLACED } } : {}) },
    data: { createdAt: new Date() }
  })
  return count > 0
}

/** Begins to replace the workout's file by this one. Null when the workout holds one accepted later. */
export async function beginFitFileReplacement(
  workoutId: string,
  file: { id: string; createdAt: Date }
): Promise<{ replacedId: string | null } | null> {
  const linked = await prisma.fitFile.findUnique({ where: { workoutId }, select: { id: true } })
  if (!linked || linked.id === file.id) return { replacedId: null }
  const { count } = await prisma.fitFile.updateMany({
    where: { id: linked.id, workoutId, createdAt: { lte: file.createdAt } },
    data: { createdAt: BEING_REPLACED }
  })
  return count > 0 ? { replacedId: linked.id } : null
}

/** Links the file whose data the workout holds now, in the place of the one that it replaces. */
export async function finishFitFileReplacement(
  workoutId: string,
  fitFileId: string,
  replacedId: string | null
): Promise<void> {
  // Sent again meanwhile, the replaced file came as a new one. So nothing waits for this one.
  if (replacedId) await prisma.fitFile.deleteMany({ where: { id: replacedId, workoutId } })
  await prisma.fitFile.update({
    where: { id: fitFileId },
    data: { workoutId },
    select: { id: true }
  })
}

/** Removes a file that came too late, unless it was accepted again since `acceptedUntil`. */
export async function removeOutdatedFitFile(id: string, acceptedUntil: Date): Promise<void> {
  await prisma.fitFile.deleteMany({
    where: { id, workoutId: null, createdAt: { lte: acceptedUntil } }
  })
}

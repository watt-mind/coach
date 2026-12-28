import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { prisma } from './db'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'

/** Folder deletion takes the same lock, so the destination survives until the write commits. */
export function saveInLibraryFolder<T>(
  kind: 'plan' | 'workout',
  userId: string,
  folderId: string | null | undefined,
  save: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  if (!folderId) return save(prisma)
  return prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    const query = { where: { id: folderId, userId }, select: { id: true } }
    const folder =
      kind === 'plan'
        ? await tx.trainingPlanFolder.findFirst(query)
        : await tx.workoutTemplateFolder.findFirst(query)
    if (!folder) throw createError({ statusCode: 404, message: 'Folder not found' })
    return save(tx)
  }, USER_LOCK_TRANSACTION)
}

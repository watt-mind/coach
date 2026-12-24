import type { Prisma } from '@prisma/client'
import type { H3Event } from 'h3'
import { prisma } from './db'

export type LibraryUser = { id: string; originalUserId?: string | null }

/**
 * Counts one use per given id of a library session, for the sessions in the library of the user
 * or of the coach acting for them. Other ids are ignored. Call it once the use is saved.
 */
export async function countLibrarySessionUses(
  user: LibraryUser,
  templateIds: unknown[],
  client: Prisma.TransactionClient = prisma
) {
  const uses = new Map<string, number>()
  for (const id of templateIds) {
    if (typeof id === 'string' && id) uses.set(id, (uses.get(id) ?? 0) + 1)
  }

  const ownerIds = [user.id, user.originalUserId || user.id]
  // A fixed order, so that two plans saved together cannot wait for each other.
  for (const [id, count] of [...uses].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // Raw, because a use must not count as an edit: Prisma would also set `updatedAt`.
    await client.$executeRaw`
      UPDATE "WorkoutTemplate"
      SET "usageCount" = "usageCount" + ${count}, "lastUsedAt" = ${new Date()}
      WHERE "id" = ${id} AND "userId" IN (${ownerIds[0]}, ${ownerIds[1]})
    `
  }
}

/**
 * Counts the use of a session that was just put on a calendar; it never throws. Takes the user from
 * `requireAuth`, which does not name the coach of an act-as session.
 */
export async function countScheduledLibrarySession(
  event: H3Event,
  user: LibraryUser,
  templateId: unknown
) {
  try {
    const originalUserId = event.context?.session?.user?.originalUserId
    await countLibrarySessionUses({ id: user.id, originalUserId }, [templateId])
  } catch (error) {
    console.error('Failed to count the use of a library session:', error)
  }
}

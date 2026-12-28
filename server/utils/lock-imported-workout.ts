import type { Prisma } from '@prisma/client'

/**
 * The stored workout of an imported activity, locked until the transaction ends: an edit of the
 * athlete then comes before the read or after the import. Call `lockUser` first.
 */
export async function lockImportedWorkout(
  tx: Prisma.TransactionClient,
  userId: string,
  source: string,
  externalId: string
) {
  await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "userId" = ${userId} AND "source" = ${source} AND "externalId" = ${externalId} FOR NO KEY UPDATE`
  return tx.workout.findUnique({
    where: { userId_source_externalId: { userId, source, externalId } }
  })
}

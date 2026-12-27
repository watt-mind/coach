import type { Prisma } from '@prisma/client'

/**
 * For transactions that call `lockUser`. Saving a generated week or activating a plan can hold the
 * lock for longer than the default limit of five seconds, which the wait counts towards.
 */
export const USER_LOCK_TRANSACTION = { maxWait: 10_000, timeout: 30_000 }

/**
 * Lets the calendar, race and plan changes of one athlete, and those that
 * merge, separate or delete workouts, take turns. Call it before the
 * transaction locks anything else: these changes reach workouts, races, goals and plans in
 * different orders and could otherwise block each other. Inserts that reference the user stay free.
 */
export async function lockUser(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
}

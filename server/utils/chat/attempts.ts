import type { Prisma } from '@prisma/client'
import { ACTIVE_CHAT_TURN_STATUSES } from './turns'

/**
 * Lets only one request at a time start an attempt to answer a message. Take it before a lock on
 * the room.
 */
export async function lockAttempts(tx: Prisma.TransactionClient, lineageId: string) {
  const lockKey = `chat-retry:${lineageId}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
}

/** The attempt that is already running for the message. Every retry shares its lineage. */
export function findActiveAttempt(
  client: Prisma.TransactionClient,
  lineageId: string,
  exceptTurnId?: string
) {
  return client.chatTurn.findFirst({
    where: {
      lineageId,
      status: { in: ACTIVE_CHAT_TURN_STATUSES },
      ...(exceptTurnId ? { id: { not: exceptTurnId } } : {})
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true }
  })
}

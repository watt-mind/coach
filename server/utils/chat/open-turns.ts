import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { CHAT_TURN_STATUS } from './turns'

/** An older turn is stuck, and the recovery ends it. */
const OPEN_TURN_MAX_AGE_MS = 30 * 60 * 1000

/**
 * The answers a user still waits for, in all rooms, whose usage is not logged yet. Each holds one
 * unit of the allowance, except the answer to an approval, which mostly needs none. With `before`, only turns that came earlier than that one: of two at the
 * same moment the first keeps its place. An edit replaces the answers of its own room, so it leaves
 * that one out with `exceptRoomId`.
 */
export async function countOpenChatTurns(
  userId: string,
  { before, exceptRoomId }: { before?: { id: string; createdAt: Date }; exceptRoomId?: string } = {}
): Promise<number> {
  // Enqueuing, resuming and every step of the work renew the heartbeat.
  const cutoff = new Date(Date.now() - OPEN_TURN_MAX_AGE_MS)
  return prisma.chatTurn.count({
    where: {
      userId,
      ...(exceptRoomId ? { roomId: { not: exceptRoomId } } : {}),
      status: {
        in: [
          CHAT_TURN_STATUS.QUEUED,
          CHAT_TURN_STATUS.RECEIVED,
          CHAT_TURN_STATUS.RUNNING,
          CHAT_TURN_STATUS.STREAMING,
          CHAT_TURN_STATUS.WAITING_FOR_TOOLS
        ]
      },
      metadata: { path: ['approvalId'], equals: Prisma.DbNull },
      AND: {
        OR: [
          { lastHeartbeatAt: { gte: cutoff } },
          { lastHeartbeatAt: null, createdAt: { gte: cutoff } }
        ]
      },
      llmUsage: { none: { operation: 'chat', success: true, counted: true } },
      ...(before
        ? {
            OR: [
              { createdAt: { lt: before.createdAt } },
              { createdAt: before.createdAt, id: { lt: before.id } }
            ]
          }
        : {})
    }
  })
}

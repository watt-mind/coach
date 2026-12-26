import { Prisma } from '@prisma/client'
import { prisma } from '../db'

/**
 * Adds the skill selection of each message's turn. The rest of the turn's metadata stays in the
 * database: it holds the whole request of that turn, so reading it makes long chats slow.
 */
export async function attachTurnSkillSelections<T extends { turn?: { id: string } | null }>(
  messages: T[],
  client: Prisma.TransactionClient = prisma
) {
  const turnIds = [...new Set(messages.flatMap(({ turn }) => (turn ? [turn.id] : [])))]
  if (turnIds.length === 0) return messages

  const rows = await client.$queryRaw<{ id: string; skillSelection: unknown }[]>`
    SELECT "id", "metadata"->'skillSelection' AS "skillSelection"
    FROM "ChatTurn"
    WHERE "id" IN (${Prisma.join(turnIds)})
  `
  const selections = new Map(rows.map(({ id, skillSelection }) => [id, skillSelection]))

  return messages.map((message) => {
    const skillSelection = message.turn && selections.get(message.turn.id)
    return skillSelection
      ? { ...message, turn: { ...message.turn, metadata: { skillSelection } } }
      : message
  })
}

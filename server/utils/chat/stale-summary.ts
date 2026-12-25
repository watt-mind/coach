import type { Prisma } from '@prisma/client'

/**
 * Room metadata without the history summary, or null when the summary can stay: it only stays if
 * its cursor message still exists and is older than the message that is rewritten.
 */
export async function dropStaleSummary(
  tx: Prisma.TransactionClient,
  roomMetadata: unknown,
  rewrittenMessage: { id: string; createdAt: Date }
) {
  const {
    historySummary,
    lastSummarizedMessageId,
    summarizedCount,
    lastSummarizedAt,
    lastSummarizedTokenEstimate,
    ...rest
  } = (roomMetadata as Record<string, any> | null) || {}

  if (!historySummary && !lastSummarizedMessageId) return null

  if (lastSummarizedMessageId && lastSummarizedMessageId !== rewrittenMessage.id) {
    const cursor = await tx.chatMessage.findUnique({
      where: { id: lastSummarizedMessageId },
      select: { createdAt: true }
    })
    if (cursor && cursor.createdAt < rewrittenMessage.createdAt) return null
  }

  return rest as Prisma.InputJsonObject
}

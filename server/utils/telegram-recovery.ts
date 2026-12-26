import { Prisma } from '@prisma/client'
import { prisma } from './db'
import { sendTelegramMessage } from './telegram'

export const ANSWER_LIMIT_MS = 5 * 60 * 1000
export const UNFINISHED_REPLY =
  "I was interrupted and couldn't finish your last request. Part of it may already be saved, so please check and ask me again."

// Queued updates have a chatId in their payload. Inline commands handle their own redelivery.
export async function recoverInterruptedTelegramReplies(chatId?: string) {
  const cutoff = new Date(Date.now() - ANSWER_LIMIT_MS)
  const rows = await prisma.webhookLog.findMany({
    where: {
      provider: 'telegram',
      status: 'PROCESSING',
      payload: chatId
        ? { path: ['chatId'], equals: chatId }
        : { path: ['chatId'], not: Prisma.AnyNull },
      OR: [{ processedAt: { lt: cutoff } }, { processedAt: null, createdAt: { lt: cutoff } }]
    },
    select: { id: true, processedAt: true, payload: true },
    orderBy: { createdAt: 'asc' },
    take: 25
  })
  for (const row of rows) {
    const target = (row.payload as Prisma.JsonObject | null)?.chatId
    if (typeof target !== 'string') continue
    // A worker may have renewed its claim or finished since the read.
    const { count } = await prisma.webhookLog.updateMany({
      where: { id: row.id, status: 'PROCESSING', processedAt: row.processedAt },
      data: {
        status: 'FAILED',
        error: 'Interrupted before it was answered',
        processedAt: new Date()
      }
    })
    if (!count) continue
    try {
      await sendTelegramMessage(target, UNFINISHED_REPLY)
    } catch {
      console.error('[Telegram] Could not deliver interruption notice')
    }
  }
}

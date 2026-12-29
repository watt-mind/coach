import { randomUUID } from 'node:crypto'
import { dispatchTask } from './task-dispatcher'
import { Prisma } from '@prisma/client'
import { prisma } from './db'
import { sendTelegramMessage } from './telegram'
import { answerText, chatAnswerLocale } from './chat/answer-texts'
import type { UiLocale } from '../../shared/ui-locale'

export const ANSWER_LIMIT_MS = 5 * 60 * 1000

export function telegramQueueCutoff() {
  return new Date(Date.now() - 60 * 60 * 1000)
}

/** The language of the account that a chat belongs to. Never fails. */
export async function telegramChatLocale(chatId: string | number): Promise<UiLocale> {
  try {
    const link = await prisma.integration.findFirst({
      where: { provider: 'telegram', externalUserId: String(chatId) },
      select: { user: { select: { uiLanguage: true, language: true } } }
    })
    return chatAnswerLocale(link?.user)
  } catch {
    return 'en'
  }
}

export async function sendInterruptedReply(chatId: string) {
  const locale = await telegramChatLocale(chatId)
  return sendTelegramMessage(chatId, answerText(locale, 'telegram_interrupted'))
}

async function notify(chatId: string, kind: 'interrupted' | 'expired') {
  try {
    if (kind === 'interrupted') await sendInterruptedReply(chatId)
    // It never left the queue, so nothing can have been saved
    else
      await sendTelegramMessage(
        chatId,
        answerText(await telegramChatLocale(chatId), 'telegram_waited_too_long')
      )
  } catch {
    console.error('[Telegram] Could not deliver interruption notice')
  }
}

// A job can exhaust its retries before it even reads the queue. Wake each chat once per sweep.
async function recoverQueuedChats() {
  const expiry = telegramQueueCutoff()
  const chats = await prisma.$queryRaw<{ chatId: string; waiting: boolean; expired: boolean }[]>`
    SELECT payload->>'chatId' AS "chatId",
      bool_or("createdAt" >= ${expiry}) AS waiting,
      bool_or("createdAt" < ${expiry}) AS expired
    FROM "WebhookLog"
    WHERE provider='telegram' AND status='TELEGRAM_QUEUED'
      AND "createdAt" < ${new Date(Date.now() - 120000)}
      AND payload->>'chatId' IS NOT NULL
    GROUP BY payload->>'chatId'
  `
  for (const { chatId, waiting, expired } of chats) {
    try {
      if (expired) {
        const { count } = await prisma.webhookLog.updateMany({
          where: {
            provider: 'telegram',
            status: 'TELEGRAM_QUEUED',
            createdAt: { lt: expiry },
            payload: { path: ['chatId'], equals: chatId }
          },
          data: {
            status: 'FAILED',
            error: 'Expired before it was answered',
            processedAt: new Date()
          }
        })
        if (count) await notify(chatId, 'expired')
      }
      if (waiting)
        await dispatchTask(
          'telegram-reply',
          { chatId },
          { concurrencyKey: chatId, id: randomUUID() }
        )
    } catch {
      console.error('[Telegram] Could not recover queued chat')
    }
  }
}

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
    if (count) await notify(target, 'interrupted')
  }
  if (chatId === undefined) await recoverQueuedChats()
}

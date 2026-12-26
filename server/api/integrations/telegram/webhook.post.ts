import { prisma } from '../../../utils/db'
import { sendTelegramMessage } from '../../../utils/telegram'
import { secretsMatch } from '../../../utils/secret-compare'
import { dispatchTask, getTaskDriver } from '../../../utils/task-dispatcher'
import { runTelegramUpdate } from '../../../utils/telegram-coach'

/** PENDING is reserved for the generic webhook poller. */
const ANSWERING = 'PROCESSING'
/** Longer than any answer takes. A row that is still open by then belongs to a server that is gone. */
const ANSWER_LIMIT_MS = 5 * 60 * 1000
const UNFINISHED_REPLY =
  "I was interrupted and couldn't finish your last request. Part of it may already be saved, so please check and ask me again."

/** Closes an update whose answer was cut off. Returns false while it is still being answered. */
async function closeUnfinishedUpdate(updateId: number, chatId: string) {
  const id = `telegram-update-${updateId}`
  const { count } = await prisma.webhookLog.updateMany({
    where: { id, status: ANSWERING, createdAt: { lt: new Date(Date.now() - ANSWER_LIMIT_MS) } },
    data: { status: 'FAILED', error: 'Interrupted before it was answered', processedAt: new Date() }
  })
  if (count > 0) {
    try {
      await sendTelegramMessage(chatId, UNFINISHED_REPLY)
    } catch (error) {
      // Open again, so the next delivery tells the athlete.
      await prisma.webhookLog.update({
        where: { id },
        data: { status: ANSWERING },
        select: { id: true }
      })
      throw error
    }
  }
  return (await prisma.webhookLog.count({ where: { id, status: ANSWERING } })) === 0
}

/**
 * Telegram sends an update again when the reply is late. The first delivery inserts its log row and
 * the primary key refuses the others. Returns null for an update that was already taken.
 */
async function claimUpdate(updateId: number | undefined, text: string, queuedChatId?: string) {
  try {
    const log = await prisma.webhookLog.create({
      data: {
        id: updateId === undefined ? undefined : `telegram-update-${updateId}`,
        provider: 'telegram',
        eventType: text.startsWith('/') ? 'command' : 'message',
        status: queuedChatId ? 'TELEGRAM_QUEUED' : ANSWERING,
        ...(queuedChatId
          ? {
              payload: { chatId: queuedChatId, text },
              message: String(updateId).padStart(16, '0')
            }
          : {})
      },
      select: { id: true }
    })
    return log.id
  } catch (error: any) {
    if (error?.code === 'P2002') return null
    throw error
  }
}

export default defineEventHandler(async (event) => {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (!expectedSecret) {
    console.error('[Telegram] TELEGRAM_WEBHOOK_SECRET is not set, so every message is rejected')
  }
  const secretToken = getHeader(event, 'x-telegram-bot-api-secret-token')
  if (!expectedSecret || !secretsMatch(secretToken, expectedSecret)) {
    throw createError({ statusCode: 403, message: 'Invalid secret token' })
  }

  const body = await readBody(event)
  const message = body.message

  // Answer only in private chats.
  if (!message || !message.text || message.chat?.type !== 'private') return { status: 'ignored' }

  // Keep link commands (which can carry a one-time token) out of queued storage.
  if (
    getTaskDriver() !== 'inline' &&
    Number.isSafeInteger(body.update_id) &&
    !message.text.startsWith('/start')
  ) {
    const chatId = String(message.chat.id)
    const id = await claimUpdate(body.update_id, message.text, chatId)
    if (
      !id &&
      !(await prisma.webhookLog.count({
        where: { id: `telegram-update-${body.update_id}`, status: 'TELEGRAM_QUEUED' }
      }))
    )
      return { status: 'duplicate' }
    // If dispatch fails Telegram can deliver again and wake the same waiting row.
    await dispatchTask(
      'telegram-reply',
      { chatId },
      { concurrencyKey: chatId, idempotencyKey: `telegram-${body.update_id}` }
    )
    return { status: 'queued' }
  }

  const logId = await claimUpdate(body.update_id, message.text)
  if (!logId) {
    if (await closeUnfinishedUpdate(body.update_id, message.chat.id.toString())) {
      return { status: 'duplicate' }
    }
    // Telegram asks again later, so an answer that is cut off meanwhile doesn't go unnoticed.
    setResponseStatus(event, 503)
    return { status: 'in_progress' }
  }

  return runTelegramUpdate(logId, body, false)
})

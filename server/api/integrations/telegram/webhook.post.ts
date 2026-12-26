import { z } from 'zod'
import { prisma } from '../../../utils/db'
import { chatService } from '../../../utils/services/chatService'
import { sendTelegramMessage, sendTelegramAction } from '../../../utils/telegram'
import { secretsMatch } from '../../../utils/secret-compare'
import { generateText, isStepCount } from 'ai'
import {
  boundMessagesForModel,
  buildPersistedToolCalls,
  expandStoredChatMessages
} from '../../../utils/chat/history'
import { classifyChatSkills, expandSkillSelectionForRequest } from '../../../utils/chat/skills'
import { buildTurnExecutionSkillConfig } from '../../../utils/chat/turn-executor'
import { signChatMessages } from '../../../utils/chat-files'
import { transformHistoryToCoreMessages } from '../../../utils/ai-history'
import { normalizeCoreMessagesForGemini } from '../../../utils/chat/core-message-normalizer'
import { sanitizeCoreMessagesForToolApprovals } from '../../chat/sanitize-tool-approval'
import { checkQuota } from '../../../utils/quotas/engine'
import { waitForSharedLock } from '../../../utils/shared-lock'

const APPROVAL_NEEDED_REPLY =
  "This needs your approval, which Telegram can't show, so I haven't done it. Ask me again in the chat of the web or mobile app."
const PARTLY_APPROVAL_NEEDED_REPLY =
  "One step of your request needs your approval, which Telegram can't show, so I left out only that step. Ask me for it in the chat of the web or mobile app."

function buildQuotaReply(data: {
  retryAfterSeconds?: number | null
  requiredTier?: string | null
}) {
  const lines = ["You've reached your plan's chat limit, so I can't answer this one."]

  const minutes = Math.ceil((data.retryAfterSeconds ?? 0) / 60)
  if (minutes > 0) {
    const [amount, unit] = minutes < 60 ? [minutes, 'minute'] : [Math.ceil(minutes / 60), 'hour']
    lines.push(`Please try again in about ${amount} ${unit}${amount === 1 ? '' : 's'}.`)
  }
  if (data.requiredTier) {
    lines.push('For a higher limit, upgrade in Settings > Billing on the web app.')
  }
  return lines.join('\n\n')
}

/** Not PENDING: the worker's poller takes those rows, and Telegram updates have no job there. */
const ANSWERING = 'PROCESSING'
/** Longer than any answer takes. A row that is still open by then belongs to a server that is gone. */
const ANSWER_LIMIT_MS = 5 * 60 * 1000
const UNFINISHED_REPLY =
  "I was interrupted and couldn't finish your last request. Part of it may already be saved, so please check and ask me again."

/** An answer that takes longer makes Telegram deliver the waiting message again. */
const LOCK_WAIT_MS = 60 * 1000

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
async function claimUpdate(updateId: number | undefined, text: string) {
  try {
    const log = await prisma.webhookLog.create({
      data: {
        id: updateId === undefined ? undefined : `telegram-update-${updateId}`,
        provider: 'telegram',
        eventType: text.startsWith('/') ? 'command' : 'message',
        status: ANSWERING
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

  const logId = await claimUpdate(body.update_id, message.text)
  if (!logId) {
    if (await closeUnfinishedUpdate(body.update_id, message.chat.id.toString())) {
      return { status: 'duplicate' }
    }
    // Telegram asks again later, so an answer that is cut off meanwhile doesn't go unnoticed.
    setResponseStatus(event, 503)
    return { status: 'in_progress' }
  }

  let result: { status: string; error?: string }
  try {
    result = await answerMessage(message)
  } catch (error) {
    // Nothing was answered: the next delivery may try again.
    await prisma.webhookLog.deleteMany({ where: { id: logId } }).catch(() => null)
    throw error
  }

  const processed = result.status === 'processed'
  try {
    await prisma.webhookLog.update({
      where: { id: logId },
      data: {
        payload: processed ? (body as any) : undefined,
        status: result.error ? 'FAILED' : 'PROCESSED',
        message: processed ? undefined : result.status,
        error: result.error,
        processedAt: new Date()
      },
      select: { id: true }
    })
  } catch (e) {
    console.error('Failed to log webhook', e)
  }

  return { status: result.status }
})

async function answerMessage(message: any): Promise<{ status: string; error?: string }> {
  const chatId = message.chat.id.toString()
  const text = message.text

  // 1. Handle Commands
  if (text.startsWith('/start')) {
    const args = text.split(' ')
    if (args.length > 1) {
      const token = args[1]

      // Verify Token
      const shareToken = await prisma.shareToken.findUnique({
        where: { token },
        select: {
          userId: true,
          resourceType: true,
          expiresAt: true,
          user: { select: { deactivatedAt: true } }
        }
      })

      if (
        shareToken &&
        shareToken.resourceType === 'TELEGRAM_LINK' &&
        !shareToken.user?.deactivatedAt &&
        shareToken.expiresAt &&
        new Date() < shareToken.expiresAt
      ) {
        // A chat answers for one account: the latest link replaces any earlier one.
        await prisma.$transaction([
          prisma.integration.deleteMany({
            where: {
              provider: 'telegram',
              externalUserId: chatId,
              userId: { not: shareToken.userId }
            }
          }),
          prisma.integration.upsert({
            where: {
              userId_provider: {
                userId: shareToken.userId,
                provider: 'telegram'
              }
            },
            create: {
              userId: shareToken.userId,
              provider: 'telegram',
              externalUserId: chatId,
              accessToken: 'valid', // Placeholder
              ingestWorkouts: false
            },
            update: {
              externalUserId: chatId
            }
          }),
          // Cleanup token
          prisma.shareToken.delete({ where: { token } })
        ])

        await sendTelegramMessage(
          chatId,
          "🚴 **Connected!** I'm Coach Watts.\n\nI'm ready to analyze your data and help you crush your goals. Ask me anything about your training, nutrition, or recovery.",
          'Markdown'
        )
        return { status: 'linked' }
      } else {
        await sendTelegramMessage(
          chatId,
          '⚠️ This link has expired or is invalid. Please generate a new one from your Dashboard.'
        )
        return { status: 'invalid_token' }
      }
    } else {
      // Just /start without token
      // Check if already linked
      const existing = await prisma.integration.findFirst({
        where: { provider: 'telegram', externalUserId: chatId }
      })

      if (existing) {
        await sendTelegramMessage(chatId, "Welcome back! I'm ready. ⚡")
      } else {
        await sendTelegramMessage(
          chatId,
          'Welcome to Coach Watts! 🚴\n\nPlease link your account via the Dashboard to start chatting.'
        )
      }
      return { status: 'welcome' }
    }
  }

  // 2. Resolve User
  const integration = await prisma.integration.findFirst({
    where: {
      provider: 'telegram',
      externalUserId: chatId
    },
    include: { user: { select: { deactivatedAt: true } } }
  })

  if (!integration) {
    await sendTelegramMessage(chatId, 'Please link your account via the Dashboard first.')
    return { status: 'unauthorized' }
  }

  if (integration.user?.deactivatedAt) {
    await sendTelegramMessage(chatId, 'This account has been deactivated.')
    return { status: 'deactivated' }
  }

  const userId = integration.userId

  // 3. Process Chat
  await sendTelegramAction(chatId, 'typing')
  if (text === '/help' || text === '/roominfo') return await answerInRoom(chatId, text, userId)

  // Telegram sends messages in parallel. Each one has to see the answer to the one before it,
  // or both requests are read, and carried out, together.
  const release = await waitForSharedLock(`telegram-chat:${chatId}`, {
    waitMs: LOCK_WAIT_MS,
    busyError: () =>
      createError({ statusCode: 503, message: 'The previous message is still being answered' })
  })
  try {
    return await answerInRoom(chatId, text, userId)
  } finally {
    await release?.()
  }
}

async function answerInRoom(
  chatId: string,
  text: string,
  userId: string
): Promise<{ status: string; error?: string }> {
  // Find or Create Chat Room for Telegram
  // We use session-based rooms to avoid large context windows and partition conversations.
  const SESSION_TIMEOUT_MS = 6 * 60 * 60 * 1000 // 6 hours
  const existingRoom = await prisma.chatRoom.findFirst({
    where: {
      deletedAt: null,
      users: { some: { userId } },
      name: { startsWith: 'Telegram Chat' }
    },
    orderBy: { createdAt: 'desc' },
    include: {
      messages: {
        orderBy: { createdAt: 'desc' },
        take: 1
      }
    }
  })

  const latestMessage = existingRoom?.messages[0]
  const lastActivity = latestMessage?.createdAt || existingRoom?.createdAt
  const now = new Date()
  const shouldCreateNewRoom =
    !existingRoom || (lastActivity && now.getTime() - lastActivity.getTime() > SESSION_TIMEOUT_MS)

  let roomId: string

  if (shouldCreateNewRoom) {
    const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    const timeStr = now.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
    const newRoom = await prisma.chatRoom.create({
      data: {
        name: `Telegram Chat (${dateStr} ${timeStr})`,
        users: {
          create: { userId }
        }
      }
    })
    roomId = newRoom.id
  } else {
    roomId = existingRoom.id
  }

  // 4. Handle Authenticated Commands
  if (text === '/help') {
    const helpText = [
      '⚡ **Coach Watts Telegram Help**',
      '',
      '/help - Show this help message',
      '/roominfo - Get the current chat room ID',
      '/start - Restart or link your account',
      '',
      'Just send me a message to start chatting! I can help with training plans, nutrition, and analyzing your workouts.'
    ].join('\n')
    await sendTelegramMessage(chatId, helpText, 'Markdown')
    return { status: 'help' }
  }

  if (text === '/roominfo') {
    await sendTelegramMessage(chatId, `Current Room ID: \`${roomId}\``, 'Markdown')
    return { status: 'roominfo' }
  }

  // Telegram messages count toward the same chat limit as the web app.
  try {
    await checkQuota(userId, 'chat')
  } catch (error: any) {
    if (error?.statusCode !== 429) throw error
    await sendTelegramMessage(chatId, buildQuotaReply(error.data ?? {}))
    return { status: 'quota_exceeded' }
  }

  // 5. Process Chat Message
  // Save User Message
  const question = await chatService.saveUserMessage({
    userId,
    roomId,
    content: text,
    role: 'user'
  })

  // Prepare AI
  try {
    const startTime = Date.now()
    const [prepared, history] = await Promise.all([
      chatService.prepareAI(userId, roomId),
      // Build History (Last 25 messages)
      prisma.chatMessage.findMany({
        // Up to this message: without the lock, a later one can be saved already.
        where: { roomId, ...(question ? { createdAt: { lte: question.createdAt } } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          content: true,
          senderId: true,
          createdAt: true,
          files: true,
          metadata: true
        }
      })
    ])
    const {
      google,
      modelName,
      tools: allTools,
      systemInstruction: baseSystemInstruction,
      aiSettings
    } = prepared

    const expandedHistory = boundMessagesForModel(
      await signChatMessages(expandStoredChatMessages(history.reverse()), userId)
    )

    let tools = allTools
    let systemInstruction = baseSystemInstruction
    let usedSkillSelection: Awaited<ReturnType<typeof classifyChatSkills>> | undefined
    if (aiSettings && allTools && Object.keys(allTools).length > 0) {
      const routedSkillSelection = await classifyChatSkills({
        userId,
        messages: expandedHistory,
        requireToolApproval: !!aiSettings.aiRequireToolApproval,
        nutritionTrackingEnabled: aiSettings.nutritionTrackingEnabled !== false
      })
      const skillSelection = expandSkillSelectionForRequest(routedSkillSelection, text)
      usedSkillSelection = skillSelection
      const skillConfig = await buildTurnExecutionSkillConfig({
        allTools,
        baseSystemInstruction,
        skillSelection,
        aiRequireToolApproval: !!aiSettings.aiRequireToolApproval,
        nutritionTrackingEnabled: aiSettings.nutritionTrackingEnabled !== false
      })
      tools = skillConfig.tools
      systemInstruction = skillConfig.systemInstruction
    }
    // Parity with the main chat turn executor, which applies this same guard in this same
    // position. Malformed `tool-approval-response` parts crash `standardizePrompt` with
    // AI_TypeValidationError (CW-209 / CW-293); no history shape this handler can build
    // today produces one, so this is defensive — it matters if the Telegram path ever
    // accepts client-submitted messages or `expandStoredChatMessage` learns to emit
    // `approval-responded` parts. It is a no-op for valid history. (CW-294)
    //
    // The main path's *other* guard, `sanitizeChatMessagesForToolApprovals` (via
    // `normalizeMessagesForSdk`), covers client-submitted UI messages. Telegram has no
    // such input — messages come only from the DB — so its absence here is deliberate.
    const coreMessages = sanitizeCoreMessagesForToolApprovals(
      await transformHistoryToCoreMessages(expandedHistory)
    )
    const normalizedMessages = normalizeCoreMessagesForGemini(coreMessages)

    // Generate Response
    let result
    try {
      result = await generateText({
        model: google(modelName),
        instructions: systemInstruction,
        messages: normalizedMessages as any,
        tools: tools as any,
        stopWhen: isStepCount(5)
      })
    } catch (llmError: any) {
      console.error('[Telegram] LLM Generation Failed:', llmError)

      // Log failed usage
      await chatService.logLlmUsage({
        userId,
        modelName,
        modelType: 'flash',
        content: text,
        response: '',
        usage: { inputTokens: 0, outputTokens: 0 },
        messageId: 'failed-generation', // No message ID yet
        error: llmError.message || String(llmError)
      } as any) // Cast to any because we're extending the type implicitly here/need to update chatService

      throw llmError // Re-throw to be caught by outer block
    }

    // Telegram has no approve button, so a tool that waits for approval doesn't run here.
    const awaitingApproval = new Set<string>()
    for (const part of result.content ?? []) {
      if (part.type === 'tool-approval-request') awaitingApproval.add(part.toolCall.toolCallId)
    }
    const toolCallsUsed = buildPersistedToolCalls(
      result.toolCalls.filter((toolCall) => !awaitingApproval.has(toolCall.toolCallId)),
      result.toolResults
    )
    let responseText = typeof result.text === 'string' ? result.text.trim() : ''

    // Gemini can occasionally finish immediately after a tool step without producing
    // user-facing text. Continue from the provider-generated tool exchange once, with
    // tools disabled, so Telegram receives the actual answer instead of an internal
    // fallback message.
    if (awaitingApproval.size > 0) {
      const notice = toolCallsUsed.length > 0 ? PARTLY_APPROVAL_NEEDED_REPLY : APPROVAL_NEEDED_REPLY
      responseText = [responseText, notice].filter(Boolean).join('\n\n')
    } else if (!responseText && toolCallsUsed.length > 0) {
      const continuation = await generateText({
        model: google(modelName),
        instructions: `${systemInstruction}\n\nAnswer the user's latest message using the completed tool results above. Return a concise, user-facing answer in the user's language. Do not call tools.`,
        messages: [...(normalizedMessages as any[]), ...(result.responseMessages as any[])]
      })
      responseText = continuation.text.trim()
    }

    if (!responseText) {
      throw new Error('LLM response completed without user-facing text')
    }

    // Save AI Message
    const aiMsg = await chatService.saveAiMessage({
      roomId,
      content: responseText,
      metadata: {
        source: 'telegram',
        ...(usedSkillSelection ? { skillSelection: usedSkillSelection } : {}),
        toolCalls: toolCallsUsed,
        toolsUsed: toolCallsUsed.map((toolCall: any) => toolCall.name),
        toolCallCount: toolCallsUsed.length
      }
    })

    // Log Usage
    await chatService.logLlmUsage({
      userId,
      modelName,
      modelType: 'flash', // Assuming flash for now or from prepareAI if exposed
      content: text,
      response: responseText,
      usage: result.usage,
      messageId: aiMsg.id,
      durationMs: Date.now() - startTime
    } as any)

    // Send Response
    await sendTelegramMessage(chatId, responseText)
  } catch (error: any) {
    console.error('[Telegram] Chat Error:', error)
    let failure = error?.message || String(error)

    try {
      await sendTelegramMessage(chatId, 'I blew a gasket. 💥 Try again in a bit.')
    } catch (deliveryError: any) {
      failure = `${failure} | delivery failed: ${deliveryError?.message || String(deliveryError)}`
    }
    return { status: 'processed', error: failure }
  }

  return { status: 'processed' }
}

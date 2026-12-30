import { addLlmUsage, type LlmTokenUsage } from './ai-config'
import { willRetryTask, type TaskAttemptContext } from './task-retry'
import {
  recoverInterruptedTelegramReplies,
  telegramChatLocale,
  telegramQueueCutoff
} from './telegram-recovery'
import { normalizeUiLocale, type UiLocale } from '../../shared/ui-locale'
import { prisma } from './db'
import { answerText, chatAnswerLocale } from './chat/answer-texts'
import { chatService } from './services/chatService'
import { sendTelegramMessage, sendTelegramAction } from './telegram'
import { generateText, isStepCount } from 'ai'
import {
  boundMessagesForModel,
  buildPersistedToolCalls,
  expandStoredChatMessages
} from './chat/history'
import { addDraftNotes, addMessageDates } from './chat/history-notes'
import { classifyChatSkills, expandSkillSelectionForRequest } from './chat/skills'
import { buildTurnExecutionSkillConfig, getChatProviderOptions } from './chat/turn-executor'
import { createModelProvider } from './ai-models'
import { withModelForFiles } from './gemini-fallback'
import { signChatMessages } from './chat-files'
import { transformHistoryToCoreMessages } from './ai-history'
import { normalizeCoreMessagesForGemini } from './chat/core-message-normalizer'
import { sanitizeCoreMessagesForToolApprovals } from '../api/chat/sanitize-tool-approval'
import { checkQuota } from './quotas/engine'
import { countOpenChatTurns } from './chat/open-turns'
import { composeChatSystemInstruction } from './chat/system-instruction'
import { wrapChatToolsForExecution } from './chat/tool-execution'

function quotaReply(
  locale: UiLocale,
  data: { retryAfterSeconds?: number | null; requiredTier?: string | null }
) {
  const lines = [answerText(locale, 'telegram_limit')]

  const minutes = Math.ceil((data.retryAfterSeconds ?? 0) / 60)
  if (minutes >= 60) {
    lines.push(answerText(locale, 'telegram_retry_hours', { count: Math.ceil(minutes / 60) }))
  } else if (minutes > 0) {
    lines.push(answerText(locale, 'telegram_retry_minutes', { count: minutes }))
  }
  if (data.requiredTier) lines.push(answerText(locale, 'telegram_upgrade'))
  return lines.join('\n\n')
}

// Jobs for a busy chat can be delayed in a different order. Take the smallest waiting update ID.
export async function answerNextTelegramMessage(
  chatId: string,
  context: TaskAttemptContext = { maxAttempts: 3 }
) {
  await recoverInterruptedTelegramReplies(chatId)
  const next = await prisma.webhookLog.findFirst({
    where: {
      provider: 'telegram',
      status: 'TELEGRAM_QUEUED',
      createdAt: { gte: telegramQueueCutoff() },
      payload: { path: ['chatId'], equals: chatId }
    },
    orderBy: { message: 'asc' },
    select: { id: true, payload: true, message: true }
  })
  if (!next) return
  const claim = await prisma.webhookLog.updateMany({
    where: { id: next.id, status: 'TELEGRAM_QUEUED' },
    data: { status: 'PROCESSING', message: null, processedAt: new Date() }
  })
  if (!claim.count) return
  const { text, attempts = 0 } = next.payload as { text: string; attempts?: number }
  // While PROCESSING, processedAt is the last proof that the worker is still answering.
  const heartbeat = setInterval(async () => {
    try {
      await prisma.webhookLog.updateMany({
        where: { id: next.id, status: 'PROCESSING' },
        data: { processedAt: new Date() }
      })
    } catch {
      console.error('[Telegram] Could not renew reply claim')
    }
  }, 30000)
  try {
    return await runTelegramUpdate(
      next.id,
      { message: { chat: { id: chatId }, text } },
      { order: next.message, attempts: attempts + 1, context }
    )
  } finally {
    clearInterval(heartbeat)
  }
}

export async function runTelegramUpdate(
  logId: string,
  body: any,
  queued: false | { order: string | null; attempts: number; context: TaskAttemptContext }
) {
  const message = body.message
  let canRetry = true
  let result: { status: string; error?: string }
  try {
    result = await answerMessage(message, () => {
      canRetry = false
    })
  } catch (error) {
    if (queued) {
      // Jobs for one chat can trade places, so count attempts on the update too.
      const where = { id: logId, status: 'PROCESSING' }
      if (canRetry && queued.attempts < 3 && willRetryTask(error, queued.context)) {
        await prisma.webhookLog.updateMany({
          where,
          data: {
            status: 'TELEGRAM_QUEUED',
            message: queued.order,
            processedAt: null,
            payload: { chatId: message.chat.id, text: message.text, attempts: queued.attempts }
          }
        })
        throw error
      }
      const { count } = await prisma.webhookLog.updateMany({
        where,
        data: {
          status: 'FAILED',
          error: error instanceof Error ? error.message : 'Telegram processing failed',
          processedAt: new Date()
        }
      })
      if (count && canRetry) {
        try {
          await sendTelegramMessage(
            message.chat.id,
            answerText(await telegramChatLocale(message.chat.id), 'telegram_failed')
          )
        } catch {
          console.error('[Telegram] Could not deliver failure notice')
        }
      }
      return { status: 'failed' }
    }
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
}

async function answerMessage(
  message: any,
  committed: () => void
): Promise<{ status: string; error?: string }> {
  const chatId = message.chat.id.toString()
  const text = message.text
  const reply = (...args: Parameters<typeof sendTelegramMessage>) => {
    // A delivery timeout can happen after Telegram has accepted the message.
    committed()
    return sendTelegramMessage(...args)
  }

  // Nobody knows yet whose chat this is, so the language of their Telegram app has to do
  const appLocale = normalizeUiLocale(message.from?.language_code) ?? 'en'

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
          user: { select: { deactivatedAt: true, uiLanguage: true, language: true } }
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

        await reply(
          chatId,
          answerText(chatAnswerLocale(shareToken.user), 'telegram_connected'),
          'Markdown'
        )
        return { status: 'linked' }
      } else {
        await reply(chatId, answerText(appLocale, 'telegram_link_expired'))
        return { status: 'invalid_token' }
      }
    } else {
      // Just /start without token
      // Check if already linked
      const existing = await prisma.integration.findFirst({
        where: { provider: 'telegram', externalUserId: chatId },
        select: { user: { select: { uiLanguage: true, language: true } } }
      })

      await reply(
        chatId,
        existing
          ? answerText(chatAnswerLocale(existing.user), 'telegram_welcome_back')
          : answerText(appLocale, 'telegram_not_linked')
      )
      return { status: 'welcome' }
    }
  }

  // 2. Resolve User
  const integration = await prisma.integration.findFirst({
    where: {
      provider: 'telegram',
      externalUserId: chatId
    },
    include: {
      user: { select: { deactivatedAt: true, uiLanguage: true, language: true, timezone: true } }
    }
  })

  if (!integration) {
    await reply(chatId, answerText(appLocale, 'telegram_not_linked'))
    return { status: 'unauthorized' }
  }

  const locale = chatAnswerLocale(integration.user)
  if (integration.user?.deactivatedAt) {
    await reply(chatId, answerText(locale, 'telegram_deactivated'))
    return { status: 'deactivated' }
  }

  const userId = integration.userId

  // 3. Process Chat
  await sendTelegramAction(chatId, 'typing')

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
    const formatTime = (timeZone: string) =>
      new Intl.DateTimeFormat(locale, {
        timeZone,
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(now)
    let timestamp: string
    try {
      timestamp = formatTime(integration.user?.timezone || 'UTC')
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      timestamp = formatTime('UTC')
    }
    const newRoom = await prisma.chatRoom.create({
      data: {
        name: `Telegram Chat (${timestamp})`,
        users: {
          create: { userId }
        }
      }
    })
    roomId = newRoom.id
  } else {
    roomId = existingRoom.id
  }

  const roomMetadata = shouldCreateNewRoom
    ? null
    : (existingRoom.metadata as Record<string, any> | null)

  // 4. Handle Authenticated Commands
  if (text === '/help') {
    await reply(chatId, answerText(locale, 'telegram_help'), 'Markdown')
    return { status: 'help' }
  }

  if (text === '/roominfo') {
    await reply(chatId, `Current Room ID: \`${roomId}\``, 'Markdown')
    return { status: 'roominfo' }
  }

  // Telegram messages count toward the same chat limit as the web app.
  try {
    await checkQuota(userId, 'chat', { reserved: await countOpenChatTurns(userId) })
  } catch (error: any) {
    if (error?.statusCode !== 429) throw error
    await reply(chatId, quotaReply(locale, error.data ?? {}))
    return { status: 'quota_exceeded' }
  }

  // 5. Process Chat Message
  // Save User Message
  await chatService.saveUserMessage({
    userId,
    roomId,
    content: text,
    role: 'user'
  })
  committed()

  // Prepare AI
  try {
    const startTime = Date.now()
    const [prepared, history] = await Promise.all([
      chatService.prepareAI(userId, roomId),
      // Build History (Last 25 messages)
      prisma.chatMessage.findMany({
        where: { roomId },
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
      modelSettings: chatSettings,
      tools: preparedTools,
      systemInstruction: athleteInstruction,
      aiSettings
    } = prepared
    // Makes the same change only once per message, as the web chat does.
    const allTools = wrapChatToolsForExecution(preparedTools as any) as typeof preparedTools
    const baseSystemInstruction = await composeChatSystemInstruction({
      userId,
      roomId,
      roomMetadata,
      memoryEnabled: !!aiSettings?.aiMemoryEnabled,
      baseSystemInstruction: athleteInstruction
    })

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
        roomMetadata,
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
      await transformHistoryToCoreMessages(
        addMessageDates(addDraftNotes(expandedHistory), prepared.userProfile?.timezone || 'UTC')
      )
    )
    const normalizedMessages = normalizeCoreMessagesForGemini(coreMessages)
    const modelSettings = withModelForFiles(chatSettings, coreMessages)
    const modelName = modelSettings.modelId
    const languageModel = createModelProvider()(modelName)

    // Generate Response
    let result
    try {
      result = await generateText({
        model: languageModel,
        providerOptions: getChatProviderOptions(modelSettings),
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

    let usage: LlmTokenUsage = result.usage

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
      const notice = answerText(
        locale,
        toolCallsUsed.length > 0 ? 'telegram_part_needs_approval' : 'telegram_needs_approval'
      )
      responseText = [responseText, notice].filter(Boolean).join('\n\n')
    } else if (!responseText && toolCallsUsed.length > 0) {
      const continuation = await generateText({
        model: languageModel,
        providerOptions: getChatProviderOptions(modelSettings),
        instructions: `${systemInstruction}\n\nAnswer the user's latest message using the completed tool results above. Return a concise, user-facing answer in the user's language. Do not call tools.`,
        messages: [...(normalizedMessages as any[]), ...(result.responseMessages as any[])]
      })
      responseText = continuation.text.trim()
      usage = addLlmUsage(usage, continuation.usage)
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
      usage,
      messageId: aiMsg.id,
      durationMs: Date.now() - startTime
    } as any)

    // Send Response
    try {
      await sendTelegramMessage(chatId, responseText)
    } catch (error: any) {
      return { status: 'processed', error: error.message || 'Telegram delivery failed' }
    }
  } catch (error: any) {
    console.error('[Telegram] Chat Error:', error)
    let failure = error?.message || String(error)

    try {
      await sendTelegramMessage(chatId, answerText(locale, 'telegram_failed'))
    } catch (deliveryError: any) {
      failure = `${failure} | delivery failed: ${deliveryError?.message || String(deliveryError)}`
    }
    return { status: 'processed', error: failure }
  }

  return { status: 'processed' }
}

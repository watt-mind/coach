import { logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import { formatUserDate, getUserTimezone } from '../server/utils/date'
import { getToolResultError } from '../server/utils/chat/tool-execution'
import { shortenText } from '../server/utils/llm-text-limits'
import { assertGeminiText, createGeminiProvider } from '../server/utils/gemini-provider'
import { generateText } from 'ai'
import { calculateLlmCost } from '../server/utils/ai-config'
import { ACTIVE_CHAT_TURN_STATUSES } from '../server/utils/chat/turns'
import { extractMemoryCandidatesFromConversation } from '../server/utils/chat/memory-extraction'
import { dispatchTask } from '../server/utils/task-dispatcher'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { userMemoryService } from '../server/utils/services/userMemoryService'

/** What the tools of a message did, in one short line each. */
function toolOutcomes(message: { senderId: string; metadata?: unknown }): string[] {
  const metadata = (message.metadata as Record<string, any> | null | undefined) || {}
  // Telegram keeps the results with its answer, the other chats in a message of their own.
  const calls =
    message.senderId === 'system_tool'
      ? metadata.toolResponse
      : metadata.source === 'telegram'
        ? metadata.toolCalls
        : null
  if (!Array.isArray(calls)) return []

  return calls.map((call: any) => {
    if (call?.type === 'tool-approval-response') {
      return `The athlete ${call.approved ? 'approved' : 'declined'} a prepared action.`
    }
    const result = call?.result ?? call?.response
    const error = getToolResultError(result)
    const outcome = error
      ? `failed: ${error}`
      : typeof result?.message === 'string'
        ? result.message
        : JSON.stringify(result ?? null)
    return `${call?.toolName || call?.name}: ${shortenText(outcome, 200)}`
  })
}

const INCREMENTAL_SUMMARY_MIN_MESSAGES = 12
const INCREMENTAL_SUMMARY_MIN_TOKENS = 1000
const BATCH_SIZE = 50

/** The next batch of messages after the last summarized one, up to an answer still being written. */
async function readSettledMessages(roomId: string, lastId?: string) {
  const cursor = lastId
    ? await prisma.chatMessage.findUnique({ where: { id: lastId }, select: { createdAt: true } })
    : null
  const newMessages = await prisma.chatMessage.findMany({
    where: {
      roomId,
      // Several messages can share a time, so the id decides among them.
      ...(cursor
        ? {
            createdAt: { gte: cursor.createdAt },
            OR: [{ createdAt: { gt: cursor.createdAt } }, { id: { gt: lastId } }]
          }
        : {})
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: BATCH_SIZE,
    select: {
      id: true,
      senderId: true,
      content: true,
      turnId: true,
      createdAt: true,
      metadata: true
    }
  })

  // An answer that is still being written waits for the next run, with everything after it.
  const openTurns = await prisma.chatTurn.findMany({
    where: { roomId, status: { in: ACTIVE_CHAT_TURN_STATUSES } },
    select: { id: true, userMessageId: true }
  })
  const firstUnsettled = newMessages.findIndex((message) =>
    openTurns.some((turn) => turn.id === message.turnId || turn.userMessageId === message.id)
  )
  return firstUnsettled === -1 ? newMessages : newMessages.slice(0, firstUnsettled)
}

const estimateTokens = (messages: { content: string }[]) =>
  messages.reduce(
    (sum, m) => sum + (typeof m.content === 'string' ? Math.ceil(m.content.length / 4) : 0),
    0
  )

const isEnoughForNextSummary = (messages: { content: string }[]) =>
  messages.length >= INCREMENTAL_SUMMARY_MIN_MESSAGES ||
  estimateTokens(messages) >= INCREMENTAL_SUMMARY_MIN_TOKENS

export const summarizeChatTask = task({
  id: 'summarize-chat',
  run: async (payload: { roomId: string; userId: string; forceRename?: boolean }) => {
    const { roomId, userId, forceRename } = payload
    const TITLE_MIN_MESSAGES = 2
    const TITLE_MIN_TOKENS = 60
    const INITIAL_SUMMARY_MIN_MESSAGES = 4
    const INITIAL_SUMMARY_MIN_TOKENS = 220

    logger.info(`Starting processing for room ${roomId}`)

    // 0. Fetch Room Data
    const roomData = await prisma.chatRoom.findUnique({
      where: { id: roomId },
      select: { name: true, metadata: true, deletedAt: true }
    })

    if (!roomData || roomData.deletedAt) {
      logger.error(`Room ${roomId} not found`)
      return { success: false, reason: 'room_not_found' }
    }

    const metadata = (roomData.metadata as any) || {}
    const lastId = metadata.lastSummarizedMessageId

    // 1. Fetch NEW messages for the room (after the last summarized one)
    const messages = await readSettledMessages(roomId, lastId)

    const hasGeneratedTitle = Boolean(metadata.titleGeneratedAt)
    const shouldRename =
      forceRename || ((!roomData.name || roomData.name === 'New Chat') && !hasGeneratedTitle)

    const estimatedNewTokens = estimateTokens(messages)

    if (messages.length < INITIAL_SUMMARY_MIN_MESSAGES && !lastId) {
      if (!shouldRename) {
        logger.info(`Not enough messages to start summarization in room ${roomId}`)
        return { success: false, reason: 'too_few_messages' }
      }
      logger.info(
        `Chat is new or forceRename requested, proceeding with rename (messages: ${messages.length})`
      )
    }

    const formatConversation = (list: Pick<(typeof messages)[number], 'senderId' | 'content'>[]) =>
      list
        .filter((m) => m.senderId !== 'system_tool')
        .map((m) => `${m.senderId === 'ai_agent' ? 'Assistant' : 'User'}: ${m.content}`)
        .join('\n\n')

    let hasEnoughContextForRename =
      messages.length >= TITLE_MIN_MESSAGES || estimatedNewTokens >= TITLE_MIN_TOKENS
    let titleContext = formatConversation(messages)

    // A requested rename must run on what was already summarized too, not only on what is new.
    if (forceRename && !hasEnoughContextForRename) {
      const recent = await prisma.chatMessage.findMany({
        where: { roomId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          senderId: true,
          content: true
        }
      })
      titleContext = [
        metadata.historySummary ? `Summary so far: ${metadata.historySummary}` : '',
        formatConversation(recent.reverse())
      ]
        .filter(Boolean)
        .join('\n\n')
      hasEnoughContextForRename = Boolean(titleContext)
    }

    if (messages.length === 0 && !(forceRename && hasEnoughContextForRename)) {
      logger.info(`No new messages to process in room ${roomId}`)
      return { success: true, reason: 'up_to_date' }
    }

    // 2. Format messages for the AI. The dates give words such as "tomorrow" their meaning.
    const timezone = await getUserTimezone(userId)
    const conversationText = messages
      .flatMap((m) => {
        const date = m.createdAt
          ? `[${formatUserDate(m.createdAt, timezone, 'yyyy-MM-dd HH:mm')}] `
          : ''
        const text =
          m.senderId === 'system_tool'
            ? []
            : [`${m.senderId === 'ai_agent' ? 'Assistant' : 'User'}: ${m.content}`]
        return [...text, ...toolOutcomes(m).map((line) => `Tool result: ${line}`)].map(
          (line) => date + line
        )
      })
      .join('\n\n')

    const extractionMessages = messages
      .map((message) => ({
        role: message.senderId === 'ai_agent' ? ('assistant' as const) : ('user' as const),
        content: String(message.content || '').trim(),
        id: message.id,
        createdAt: (message.metadata as Record<string, any> | null)?.editedAt ?? message.createdAt
      }))
      .filter((message) => message.content.length > 0)

    // 3. Call AI to summarize, rename, and extract memories in parallel
    const google = createGeminiProvider()
    const LLM_CALL_TIMEOUT_MS = 60_000

    const existingSummary = metadata.historySummary || ''

    // Summarize when we have meaningful new context.
    const shouldSummarizeInitially =
      !lastId &&
      (messages.length >= INITIAL_SUMMARY_MIN_MESSAGES ||
        estimatedNewTokens >= INITIAL_SUMMARY_MIN_TOKENS)
    const shouldSummarizeIncrementally = Boolean(lastId) && isEnoughForNextSummary(messages)
    const shouldSummarize = shouldSummarizeInitially || shouldSummarizeIncrementally
    const shouldGenerateTitle = shouldRename && hasEnoughContextForRename

    const summaryPromise = shouldSummarize
      ? (async () => {
          logger.info(`Generating summary for ${messages.length} messages`)
          const {
            text: newSummary,
            usage: summaryUsage,
            finishReason
          } = await generateText({
            model: google('gemini-flash-lite-latest'),
            instructions: `You are an expert at condensing training conversations. 
        Summarize the chat between an athlete and their AI coach.
        Each line starts with the athlete's local date and time. Write dates instead of words such as "today" or "tomorrow".
        ${existingSummary ? `IMPORTANT: Here is the PREVIOUS summary of earlier parts of this conversation: "${existingSummary}". Incorporate its key points into the new summary so no vital context is lost.` : ''}
        Focus on: Key achievements, current injuries/pains, recent workout feedback, and any specific goals discussed. Keep it under 250 words.`,
            prompt: `NEW MESSAGES IN CONVERSATION:\n${conversationText}`,
            abortSignal: AbortSignal.timeout(LLM_CALL_TIMEOUT_MS)
          })

          // An empty answer must not replace the stored summary or mark the messages as covered.
          assertGeminiText(newSummary, finishReason)

          // Log Summary Usage
          const summaryPromptTokens = summaryUsage.inputTokens || 0
          const summaryCompletionTokens = summaryUsage.outputTokens || 0
          await prisma.llmUsage.create({
            data: {
              userId,
              provider: 'google',
              model: 'gemini-flash-lite-latest',
              operation: 'summarize-chat',
              entityType: 'ChatRoom',
              entityId: roomId,
              promptTokens: summaryPromptTokens,
              completionTokens: summaryCompletionTokens,
              totalTokens: summaryPromptTokens + summaryCompletionTokens,
              estimatedCost: calculateLlmCost(
                'gemini-flash-lite-latest',
                summaryPromptTokens,
                summaryCompletionTokens
              ),
              success: true
            }
          })

          return { summary: newSummary, summarizedNewMessages: true }
        })()
      : Promise.resolve({ summary: existingSummary, summarizedNewMessages: false })

    const titlePromise = shouldGenerateTitle
      ? (async () => {
          logger.info(`Generating title for room ${roomId}`)
          const { text: title, usage: titleUsage } = await generateText({
            model: google('gemini-flash-lite-latest'),
            instructions:
              'Generate a 2-4 word catchy title for this conversation based on the user prompt. No quotes, just the title.',
            prompt: titleContext,
            abortSignal: AbortSignal.timeout(LLM_CALL_TIMEOUT_MS)
          })
          const generatedTitle = title.trim().replace(/^"|"$/g, '')

          // Log Title Usage
          const titlePromptTokens = titleUsage.inputTokens || 0
          const titleCompletionTokens = titleUsage.outputTokens || 0
          await prisma.llmUsage.create({
            data: {
              userId,
              provider: 'google',
              model: 'gemini-flash-lite-latest',
              operation: 'rename-chat',
              entityType: 'ChatRoom',
              entityId: roomId,
              promptTokens: titlePromptTokens,
              completionTokens: titleCompletionTokens,
              totalTokens: titlePromptTokens + titleCompletionTokens,
              estimatedCost: calculateLlmCost(
                'gemini-flash-lite-latest',
                titlePromptTokens,
                titleCompletionTokens
              ),
              success: true
            }
          })

          return generatedTitle
        })().catch((error) => {
          if (!shouldSummarize) throw error
          logger.error(`Title generation failed for room ${roomId}; keeping summary`, { error })
          return null
        })
      : Promise.resolve<string | null>(null)

    // Memories only come from new messages
    const memoryPromise =
      messages.length > 0
        ? (async () => {
            const { aiMemoryEnabled } = await getUserAiSettings(userId)
            if (!aiMemoryEnabled) return []
            const existingMemories = await userMemoryService.listMemories({
              userId,
              visibleInRoom: roomId
            })
            const memoryExtraction = await extractMemoryCandidatesFromConversation({
              userId,
              roomId,
              messages: extractionMessages,
              existingMemories: existingMemories.map((memory) => ({
                id: memory.id,
                scope: memory.scope,
                content: memory.content
              })),
              operation: 'summarize-chat-memory',
              entityType: 'ChatRoom',
              entityId: roomId
            })
            return memoryExtraction.candidates
          })().catch((error) => {
            if (!shouldSummarize) throw error
            logger.error(`Memory extraction failed for room ${roomId}; keeping summary`, { error })
            return []
          })
        : Promise.resolve<
            Awaited<ReturnType<typeof extractMemoryCandidatesFromConversation>>['candidates']
          >([])

    const [{ summary, summarizedNewMessages }, newTitle, memoryCandidates] = await Promise.all([
      summaryPromise,
      titlePromise,
      memoryPromise
    ])

    // 4. Update ChatRoom metadata and name, unless the conversation changed meanwhile. The memories
    // are saved with them: once the cursor has moved, these messages are not read again.
    const written = await prisma.$transaction(async (tx) => {
      // Before the room lock: saving a room memory locks in this order too.
      if (memoryCandidates.length > 0) await userMemoryService.lockUserMemories(tx, userId)
      await tx.$queryRaw`SELECT "id" FROM "ChatRoom" WHERE "id" = ${roomId} FOR UPDATE`

      const room = await tx.chatRoom.findUnique({
        where: { id: roomId },
        select: { name: true, metadata: true, deletedAt: true }
      })
      if (!room || room.deletedAt) return false

      // An edit rewrites a user message and discards everything after it. A retried or resumed turn
      // rewrites its answer.
      const current = await tx.chatMessage.findMany({
        where: { id: { in: messages.map((m) => m.id) } },
        select: { id: true, content: true }
      })
      const currentContent = new Map(current.map((m) => [m.id, m.content]))
      const nextMetadata = { ...((room.metadata as any) || {}) }
      const changed =
        nextMetadata.lastSummarizedMessageId !== lastId ||
        messages.some((m) => currentContent.get(m.id) !== m.content)
      if (changed) return false

      const lastMsg = messages[messages.length - 1]
      if (summarizedNewMessages) {
        nextMetadata.historySummary = summary
        if (lastMsg) {
          nextMetadata.lastSummarizedMessageId = lastMsg.id
        }
        nextMetadata.summarizedCount = (nextMetadata.summarizedCount || 0) + messages.length
        nextMetadata.lastSummarizedAt = new Date().toISOString()
        nextMetadata.lastSummarizedTokenEstimate = estimatedNewTokens
      }

      const title = room.name === roomData.name ? newTitle : null
      if (title) {
        nextMetadata.titleGeneratedAt = new Date().toISOString()
        if (lastMsg) {
          nextMetadata.titleGeneratedMessageId = lastMsg.id
        }
      }

      await tx.chatRoom.update({
        where: { id: roomId },
        data: {
          metadata: nextMetadata,
          name: title || undefined
        }
      })
      if (memoryCandidates.length > 0) {
        await userMemoryService.saveMemoryCandidates({
          userId,
          candidates: memoryCandidates,
          tx
        })
      }
      return { newTitle: title }
    })

    if (!written) {
      logger.info(`Conversation in room ${roomId} changed during summarization, discarding result`)
      return { success: false, reason: 'conversation_changed' }
    }

    // A backlog is worked off batch by batch, because the chat itself only sends its latest messages.
    // Every run moves the cursor, and the last one leaves too little for another summary.
    const lastSummarized = messages.at(-1)
    if (summarizedNewMessages && lastSummarized && messages.length === BATCH_SIZE) {
      try {
        if (isEnoughForNextSummary(await readSettledMessages(roomId, lastSummarized.id))) {
          await dispatchTask('summarize-chat', { roomId, userId })
        }
      } catch (error) {
        logger.error(`Could not continue the summary of room ${roomId}`, { error })
      }
    }

    logger.info(`Successfully processed room ${roomId}`)
    return { success: true, summary, newTitle: written.newTitle }
  }
})

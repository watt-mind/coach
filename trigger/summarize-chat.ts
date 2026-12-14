import { logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import { generateText } from 'ai'
import { calculateLlmCost, getFlashModelId } from '../server/utils/ai-config'
import { getOllamaModel, OLLAMA_PROVIDER_NAME } from '../server/utils/ai-provider'
import { extractMemoryCandidatesFromConversation } from '../server/utils/chat/memory-extraction'
import { userMemoryService } from '../server/utils/services/userMemoryService'

export const summarizeChatTask = task({
  id: 'summarize-chat',
  run: async (payload: { roomId: string; userId: string; forceRename?: boolean }) => {
    const { roomId, userId, forceRename } = payload
    const TITLE_MIN_MESSAGES = 2
    const TITLE_MIN_TOKENS = 60
    const INITIAL_SUMMARY_MIN_MESSAGES = 4
    const INITIAL_SUMMARY_MIN_TOKENS = 220
    const INCREMENTAL_SUMMARY_MIN_MESSAGES = 12
    const INCREMENTAL_SUMMARY_MIN_TOKENS = 1000

    logger.info(`Starting processing for room ${roomId}`)

    // 0. Fetch Room Data
    const roomData = await prisma.chatRoom.findUnique({
      where: { id: roomId },
      select: { name: true, metadata: true }
    })

    if (!roomData) {
      logger.error(`Room ${roomId} not found`)
      return { success: false, reason: 'room_not_found' }
    }

    const metadata = (roomData.metadata as any) || {}
    const lastId = metadata.lastSummarizedMessageId

    // 1. Fetch NEW messages for the room (after the last summarized one)
    const messages = await prisma.chatMessage.findMany({
      where: {
        roomId,
        ...(lastId
          ? {
              createdAt: {
                gt: (
                  await prisma.chatMessage.findUnique({
                    where: { id: lastId },
                    select: { createdAt: true }
                  })
                )?.createdAt
              }
            }
          : {})
      },
      orderBy: { createdAt: 'asc' },
      take: 50 // Process next chunk
    })

    const hasGeneratedTitle = Boolean(metadata.titleGeneratedAt)
    const shouldRename =
      forceRename || ((!roomData.name || roomData.name === 'New Chat') && !hasGeneratedTitle)

    const estimatedNewTokens = messages.reduce(
      (sum, m) => sum + (typeof m.content === 'string' ? Math.ceil(m.content.length / 4) : 0),
      0
    )

    if (messages.length < INITIAL_SUMMARY_MIN_MESSAGES && !lastId) {
      if (!shouldRename) {
        logger.info(`Not enough messages to start summarization in room ${roomId}`)
        return { success: false, reason: 'too_few_messages' }
      }
      logger.info(
        `Chat is new or forceRename requested, proceeding with rename (messages: ${messages.length})`
      )
    }

    if (messages.length === 0) {
      logger.info(`No new messages to process in room ${roomId}`)
      return { success: true, reason: 'up_to_date' }
    }

    // 2. Format messages for the AI
    const conversationText = messages
      .map((m) => {
        const role = m.senderId === 'ai_agent' ? 'Assistant' : 'User'
        return `${role}: ${m.content}`
      })
      .join('\n\n')

    const extractionMessages = messages
      .map((message) => ({
        role: message.senderId === 'ai_agent' ? ('assistant' as const) : ('user' as const),
        content: String(message.content || '').trim()
      }))
      .filter((message) => message.content.length > 0)

    // 3. Call AI to summarize and potentially rename
    const flashModelId = getFlashModelId()
    const existingSummary = metadata.historySummary || ''
    let summary = existingSummary
    let summarizedNewMessages = false

    // Summarize when we have meaningful new context.
    const shouldSummarizeInitially =
      !lastId &&
      (messages.length >= INITIAL_SUMMARY_MIN_MESSAGES ||
        estimatedNewTokens >= INITIAL_SUMMARY_MIN_TOKENS)
    const shouldSummarizeIncrementally =
      Boolean(lastId) &&
      (messages.length >= INCREMENTAL_SUMMARY_MIN_MESSAGES ||
        estimatedNewTokens >= INCREMENTAL_SUMMARY_MIN_TOKENS)

    if (shouldSummarizeInitially || shouldSummarizeIncrementally) {
      logger.info(`Generating summary for ${messages.length} messages`)
      const { text: newSummary, usage: summaryUsage } = await generateText({
        model: getOllamaModel(flashModelId),
        instructions: `You are an expert at condensing training conversations. 
        Summarize the chat between an athlete and their AI coach.
        ${existingSummary ? `IMPORTANT: Here is the PREVIOUS summary of earlier parts of this conversation: "${existingSummary}". Incorporate its key points into the new summary so no vital context is lost.` : ''}
        Focus on: Key achievements, current injuries/pains, recent workout feedback, and any specific goals discussed. Keep it under 250 words.`,
        prompt: `NEW MESSAGES IN CONVERSATION:\n${conversationText}`
      })

      summary = newSummary
      summarizedNewMessages = true

      // Log Summary Usage
      const summaryPromptTokens = summaryUsage.inputTokens || 0
      const summaryCompletionTokens = summaryUsage.outputTokens || 0
      await prisma.llmUsage.create({
        data: {
          userId,
          provider: OLLAMA_PROVIDER_NAME,
          model: flashModelId,
          operation: 'summarize-chat',
          entityType: 'ChatRoom',
          entityId: roomId,
          promptTokens: summaryPromptTokens,
          completionTokens: summaryCompletionTokens,
          totalTokens: summaryPromptTokens + summaryCompletionTokens,
          estimatedCost: calculateLlmCost(
            flashModelId,
            summaryPromptTokens,
            summaryCompletionTokens
          ),
          success: true
        }
      })
    }

    let newTitle = null
    const hasEnoughContextForRename =
      messages.length >= TITLE_MIN_MESSAGES || estimatedNewTokens >= TITLE_MIN_TOKENS
    if (shouldRename && hasEnoughContextForRename) {
      logger.info(`Generating title for room ${roomId}`)
      const { text: title, usage: titleUsage } = await generateText({
        model: getOllamaModel(flashModelId),
        instructions:
          'Generate a 2-4 word catchy title for this conversation based on the user prompt. No quotes, just the title.',
        prompt: conversationText
      })
      newTitle = title.trim().replace(/^"|"$/g, '')

      // Log Title Usage
      const titlePromptTokens = titleUsage.inputTokens || 0
      const titleCompletionTokens = titleUsage.outputTokens || 0
      await prisma.llmUsage.create({
        data: {
          userId,
          provider: OLLAMA_PROVIDER_NAME,
          model: flashModelId,
          operation: 'rename-chat',
          entityType: 'ChatRoom',
          entityId: roomId,
          promptTokens: titlePromptTokens,
          completionTokens: titleCompletionTokens,
          totalTokens: titlePromptTokens + titleCompletionTokens,
          estimatedCost: calculateLlmCost(flashModelId, titlePromptTokens, titleCompletionTokens),
          success: true
        }
      })
    }

    // 4. Update ChatRoom metadata and name
    if (summarizedNewMessages) {
      metadata.historySummary = summary
      const lastMsg = messages[messages.length - 1]
      if (lastMsg) {
        metadata.lastSummarizedMessageId = lastMsg.id
      }
      metadata.summarizedCount = (metadata.summarizedCount || 0) + messages.length
      metadata.lastSummarizedAt = new Date().toISOString()
      metadata.lastSummarizedTokenEstimate = estimatedNewTokens
    }

    if (newTitle) {
      const lastMsg = messages[messages.length - 1]
      metadata.titleGeneratedAt = new Date().toISOString()
      if (lastMsg) {
        metadata.titleGeneratedMessageId = lastMsg.id
      }
    }

    const existingMemories = await userMemoryService.listMemories({ userId })
    const memoryExtraction = await extractMemoryCandidatesFromConversation({
      userId,
      roomId,
      messages: extractionMessages,
      existingMemories: existingMemories.map((memory) => ({
        scope: memory.scope,
        content: memory.content
      })),
      operation: 'summarize-chat-memory',
      entityType: 'ChatRoom',
      entityId: roomId
    })

    if (memoryExtraction.candidates.length > 0) {
      await userMemoryService.saveMemoryCandidates({
        userId,
        candidates: memoryExtraction.candidates
      })
    }

    await prisma.chatRoom.update({
      where: { id: roomId },
      data: {
        metadata,
        name: newTitle || undefined
      }
    })

    logger.info(`Successfully processed room ${roomId}`)
    return { success: true, summary, newTitle }
  }
})

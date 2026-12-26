import { generateObject } from 'ai'
import { createGeminiProvider } from '../gemini-provider'
import type { UserMemoryCategory, UserMemoryScope } from '@prisma/client'
import { z } from 'zod/v3'
import { calculateLlmCost } from '../ai-config'
import { prisma } from '../db'
import { LLM_TEXT_LIMIT_HEADROOM, shortenText } from '../llm-text-limits'
import {
  buildMemoryCandidate,
  isSameMemory,
  userMemoryService,
  type MemoryCandidate
} from '../services/userMemoryService'

const MEMORY_EXTRACTION_MODEL_ID = 'gemini-flash-lite-latest'

// No upper bounds here: one overlong value would reject the whole extraction. Trimmed below.
const memoryCandidateSchema = z.object({
  content: z.string().min(1),
  scope: z.enum(['GLOBAL', 'ROOM']).default('GLOBAL'),
  category: z.enum(['PREFERENCE', 'GOAL', 'CONSTRAINT', 'PROFILE', 'COMMUNICATION', 'TEMPORARY']),
  confidence: z.number().min(0).max(1).default(0.5),
  sensitive: z.boolean().default(false),
  rationale: z.string().optional(),
  restatesId: z
    .string()
    .optional()
    .describe('Id of the existing memory that already states this same prohibition')
})

const memoryExtractionSchema = z.object({
  shouldExtract: z.boolean().default(false),
  candidates: z.array(memoryCandidateSchema).default([])
})

type ExistingMemory = { id?: string; scope: 'GLOBAL' | 'ROOM'; content: string }

function formatExistingMemoryList(memories: ExistingMemory[]) {
  if (!memories.length) return '(none)'
  return memories
    .map((memory) => {
      const id = memory.id ? ` (id: ${memory.id})` : ''
      return `- [${memory.scope}]${id} ${memory.content}`
    })
    .join('\n')
}

function formatConversation(messages: Array<{ role: string; content: string }>) {
  return messages
    .map((message) => `${message.role === 'assistant' ? 'Assistant' : 'User'}: ${message.content}`)
    .join('\n\n')
}

export async function extractMemoryCandidatesFromConversation(input: {
  userId: string
  roomId?: string | null
  turnId?: string | null
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  existingMemories?: ExistingMemory[]
  modelId?: string
  operation?: string
  entityType?: string
  entityId?: string | null
}) {
  const normalizedMessages = input.messages
    .map((message) => ({
      role: message.role,
      content: message.content.trim()
    }))
    .filter((message) => message.content.length > 0)

  if (!normalizedMessages.length) {
    return {
      shouldExtract: false,
      candidates: [] as MemoryCandidate[]
    }
  }

  const forgottenMemories = await userMemoryService.listForgottenMemories({
    userId: input.userId,
    roomId: input.roomId
  })

  const google = createGeminiProvider()

  const prompt = `You extract durable conversation memory from multilingual athlete coaching chats.

Return candidate memories only when the user has revealed stable, user-specific information worth remembering.

Good memory examples:
- long-term goals
- stable preferences
- communication preferences
- durable constraints or injuries
- profile facts the assistant should retain

Do not save:
- transient feelings
- one-off requests for this message only
- assistant speculation
- facts already present in the existing memory list unless the new turn clearly updates them
- anything listed under "Removed by the user", also in other words or another language
- verbose paraphrases; write concise canonical memory statements

When the user repeats, in other words or another language, something they already told you never
to do, return it with "restatesId" set to that memory's id. Set it only when both forbid the same
thing about the same subject. If either one covers anything the other does not, leave it empty.

Choose scope carefully:
- GLOBAL: applies across chats
- ROOM: only relevant to this chat thread

Existing memories:
${formatExistingMemoryList(input.existingMemories || [])}

Removed by the user:
${forgottenMemories.map(({ content }) => `- ${content}`).join('\n') || '(none)'}

Conversation:
${formatConversation(normalizedMessages)}`

  const startedAt = Date.now()

  try {
    const { object, usage } = await generateObject({
      model: google(input.modelId || MEMORY_EXTRACTION_MODEL_ID),
      schema: memoryExtractionSchema,
      prompt,
      maxRetries: 1
    })

    const candidates = (object.candidates || [])
      .filter((candidate) => candidate.confidence >= 0.75)
      .slice(0, 6)
      .map((candidate) =>
        buildMemoryCandidate({
          content: shortenText(candidate.content, 400 * LLM_TEXT_LIMIT_HEADROOM),
          scope: candidate.scope as UserMemoryScope,
          roomId: candidate.scope === 'ROOM' ? input.roomId || null : null,
          category: candidate.category as UserMemoryCategory,
          confidence: candidate.confidence,
          sensitive: candidate.sensitive,
          source: 'AUTO',
          restatesMemoryId: input.existingMemories?.some(
            (memory) => memory.id === candidate.restatesId
          )
            ? candidate.restatesId
            : null,
          metadata: {
            extraction: 'llm',
            rationale: candidate.rationale
              ? shortenText(candidate.rationale, 200 * LLM_TEXT_LIMIT_HEADROOM)
              : null
          }
        })
      )
      .filter(
        (candidate, index, array) =>
          index === array.findIndex((entry) => isSameMemory(entry, candidate))
      )

    const promptTokens = usage.inputTokens || 0
    const completionTokens = usage.outputTokens || 0
    await prisma.llmUsage
      .create({
        data: {
          userId: input.userId,
          turnId: input.turnId || null,
          provider: 'gemini',
          model: input.modelId || MEMORY_EXTRACTION_MODEL_ID,
          modelType: 'flash',
          operation: input.operation || 'memory-extract',
          entityType: input.entityType || 'ChatMessage',
          entityId: input.entityId || input.roomId || null,
          promptTokens,
          completionTokens,
          cachedTokens: usage.inputTokenDetails?.cacheReadTokens || 0,
          reasoningTokens: (usage as any).outputTokenDetails?.reasoningTokens || 0,
          totalTokens: promptTokens + completionTokens,
          estimatedCost: calculateLlmCost(
            input.modelId || MEMORY_EXTRACTION_MODEL_ID,
            promptTokens,
            completionTokens + ((usage as any).outputTokenDetails?.reasoningTokens || 0),
            usage.inputTokenDetails?.cacheReadTokens || 0
          ),
          durationMs: Date.now() - startedAt,
          retryCount: 0,
          success: true,
          promptPreview: prompt.slice(0, 1000),
          responsePreview: JSON.stringify({
            shouldExtract: object.shouldExtract,
            candidates: candidates.map((candidate) => ({
              content: candidate.content,
              scope: candidate.scope,
              category: candidate.category
            }))
          }).slice(0, 1000),
          promptFull: prompt,
          responseFull: JSON.stringify(object)
        }
      })
      .catch(() => null)

    return {
      shouldExtract: !!object.shouldExtract && candidates.length > 0,
      candidates
    }
  } catch (error: any) {
    await prisma.llmUsage
      .create({
        data: {
          userId: input.userId,
          turnId: input.turnId || null,
          provider: 'gemini',
          model: input.modelId || MEMORY_EXTRACTION_MODEL_ID,
          modelType: 'flash',
          operation: input.operation || 'memory-extract',
          entityType: input.entityType || 'ChatMessage',
          entityId: input.entityId || input.roomId || null,
          durationMs: Date.now() - startedAt,
          retryCount: 0,
          success: false,
          errorType: 'MEMORY_EXTRACTION_FAILED',
          errorMessage: error?.message || 'Memory extraction failed.',
          promptPreview: prompt.slice(0, 1000),
          promptFull: prompt
        }
      })
      .catch(() => null)

    return {
      shouldExtract: false,
      candidates: [] as MemoryCandidate[]
    }
  }
}

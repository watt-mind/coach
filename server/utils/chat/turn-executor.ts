import {
  APICallError,
  NoSuchToolError,
  ToolChoiceViolationError,
  isStepCount,
  streamText,
  type ModelMessage
} from 'ai'
import { cutAtCharacters } from '../../../shared/truncate-text'
import { createGeminiProvider } from '../gemini-provider'
import { calculateLlmCost } from '../ai-config'
import { getLlmOperationSettings } from '../ai-operation-settings'
import { getToolsWithContext } from '../ai-tools'
import { getUserAiSettings } from '../ai-user-settings'
import { prisma } from '../db'
import { getUserTimezone } from '../date'
import { formatErrorForLog } from '../errorFormatter'
import { buildGoogleProviderOptions } from '../gemini'
import {
  boundMessagesForModel,
  buildPersistedToolCalls,
  estimateTokenCount,
  expandStoredChatMessage
} from './history'
import { dispatchTask } from '../task-dispatcher'
import { isAnalysisOutdated } from '../../../shared/analysis-status'
import {
  CHAT_TURN_EVENT_TYPE,
  CHAT_TURN_EXECUTION_TIMEOUT_MS,
  CHAT_TURN_TOTAL_TIMEOUT_MS,
  CHAT_TURN_SLOW_RESPONSE_THRESHOLD_MS,
  CHAT_TURN_STATUS,
  CHAT_TURN_TIMEOUT_REASON,
  isMutatingChatTool
} from './turns'
import { buildAthleteContext } from '../services/chatContextService'
import { chatTurnService } from '../services/chatTurnService'
import { userMemoryService } from '../services/userMemoryService'
import { checkQuota } from '../quotas/engine'
import { countOpenChatTurns } from './open-turns'
import { composeChatSystemInstruction } from './system-instruction'
import { sendToUser } from '../ws-state'
import { transformHistoryToCoreMessages } from '../ai-history'
import {
  sanitizeChatMessagesForToolApprovals,
  sanitizeCoreMessagesForToolApprovals
} from '../../api/chat/sanitize-tool-approval'
import { signChatMessages } from '../chat-files'
import { denyCancelledApproval, findPendingApproval } from './approval-continuation'
import {
  pinApprovalTargets,
  refuseChangedRecord,
  refuseChangedTarget,
  runBesideOtherApprovals
} from './approval-pins'
import { leftAfterRepair, type FailedChange } from './changed-target'
import { normalizeCoreMessagesForGemini } from './core-message-normalizer'
import { addDraftNotes, addMessageDates, readSentAt } from './history-notes'
import { askBeforeAddingAgain } from './kept-changes'
import { extractMemoryCandidatesFromConversation } from './memory-extraction'
import { findToolNameRepair } from './tool-call-repair'
import { getToolResultError } from './tool-execution'
import { addMissingStartTime, describeInvalidInput } from './tool-input-repair'
import type { UiLocale } from '../../../shared/ui-locale'
import {
  answerText,
  describeLoadWarning,
  chatAnswerLocale,
  describeToolOutcome,
  describeToolWarning,
  toolLabel
} from './answer-texts'
import { findServerMessage } from '../../../shared/server-messages'
import { loadWarningReasons } from '../plans/load-warning'
import { findSavedChange, UNCERTAIN_CHANGE_MESSAGE, withConfirmation } from './uncertain-changes'
import {
  classifyChatSkills,
  composeSkillInstructions,
  expandSkillSelectionForRequest,
  resolveApprovalToolNamesForSelection,
  selectToolsForSkills,
  type ChatSkillSelection
} from './skills'

const CHAT_TURN_HEARTBEAT_INTERVAL_MS = Number(
  process.env.CHAT_TURN_HEARTBEAT_INTERVAL_MS || 15_000
)
const CHAT_TURN_EXECUTION_TIMEOUT_LIMIT_MS = Number(
  process.env.CHAT_TURN_EXECUTION_TIMEOUT_MS || CHAT_TURN_EXECUTION_TIMEOUT_MS
)
const CHAT_TURN_TOTAL_TIMEOUT_LIMIT_MS = Number(
  process.env.CHAT_TURN_TOTAL_TIMEOUT_MS || CHAT_TURN_TOTAL_TIMEOUT_MS
)
const CHAT_TURN_SLOW_RESPONSE_LIMIT_MS = Number(
  process.env.CHAT_TURN_SLOW_RESPONSE_THRESHOLD_MS || CHAT_TURN_SLOW_RESPONSE_THRESHOLD_MS
)

function createAbortError(message: string) {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

const DRAFT_PERSIST_INTERVAL_MS = 1000
/** Coalesce streaming text deltas for at most 50 ms to reduce WebSocket/Redis chatter. */
export const TEXT_DELTA_COALESCE_MS = 50
const TERMINAL_PERSIST_STATUSES = new Set<string>([
  CHAT_TURN_STATUS.COMPLETED,
  CHAT_TURN_STATUS.FAILED,
  CHAT_TURN_STATUS.INTERRUPTED
])

/** Shown to the athlete. The technical error goes to the log and the usage record only. */
const TOOL_FAILED_MESSAGE = 'This step could not be completed.'
const TURN_FAILED_MESSAGE = 'The coach could not finish this answer. Please try again.'

function getTimeoutFailureMessage(reason: string) {
  switch (reason) {
    case CHAT_TURN_TIMEOUT_REASON.FIRST_OUTPUT_TIMEOUT:
      return 'No response started within 60 seconds.'
    case CHAT_TURN_TIMEOUT_REASON.EXECUTION_TIMEOUT:
      return 'Response timed out before completion.'
    default:
      return 'Chat turn failed.'
  }
}

function hasVisibleAssistantArtifacts(input: {
  assistantText?: string
  toolCalls?: any[]
  toolApprovals?: any[]
  toolResults?: any[]
}) {
  const assistantText = typeof input.assistantText === 'string' ? input.assistantText : ''
  const toolCalls = Array.isArray(input.toolCalls) ? input.toolCalls : []
  const toolApprovals = Array.isArray(input.toolApprovals) ? input.toolApprovals : []
  const toolResults = Array.isArray(input.toolResults) ? input.toolResults : []

  return (
    assistantText.trim().length > 0 ||
    toolCalls.length > 0 ||
    toolApprovals.length > 0 ||
    toolResults.length > 0
  )
}

function buildMemoryEventFromToolResults(toolResults: any[]) {
  for (const toolResult of toolResults) {
    const toolName = toolResult?.toolName
    const result = toolResult?.result

    if (!result?.success) continue

    if (toolName === 'remember_memory') {
      return {
        action: result.action === 'updated' ? ('updated' as const) : ('saved' as const),
        memories: result.memory ? [result.memory] : [],
        notice: result.action === 'updated' ? 'Updated memory.' : 'Saved to memory.'
      }
    }

    if (toolName === 'update_memory') {
      return {
        action: 'updated' as const,
        memories: result.memory ? [result.memory] : [],
        notice: 'Updated memory.'
      }
    }

    if (toolName === 'forget_memory') {
      const memories = Array.isArray(result.matches)
        ? result.matches
        : result.memory
          ? [result.memory]
          : []

      return {
        action: 'forgotten' as const,
        memories,
        notice: 'Memory removed.'
      }
    }
  }

  return null
}

export function normalizeMessagesForSdk(inputMessages: any[]) {
  const sanitizedMessages = sanitizeChatMessagesForToolApprovals(inputMessages)
  const approvalResponses = new Map<string, { approved: boolean; reason?: string }>()

  for (const msg of sanitizedMessages) {
    if (msg.role !== 'tool') continue
    const parts = Array.isArray(msg.parts)
      ? msg.parts
      : Array.isArray(msg.content)
        ? msg.content
        : []
    for (const part of parts) {
      if (part?.type !== 'tool-approval-response') continue
      const approvalId = part.approvalId || part.toolCallId
      if (!approvalId) continue
      approvalResponses.set(approvalId, {
        approved: !!part.approved,
        reason: typeof part.reason === 'string' ? part.reason : undefined
      })
    }
  }

  return sanitizedMessages.map((msg) => {
    if (msg.role !== 'assistant' || !Array.isArray(msg.parts)) return msg

    const parts = msg.parts.map((part: any) => {
      if (!part?.type?.startsWith('tool-')) return part

      const approvalId = part.approvalId || part.approval?.id || part.toolCallId
      if (!approvalId) return part

      const response = approvalResponses.get(approvalId)
      if (!response) return part

      return {
        ...part,
        state: 'approval-responded',
        approval: {
          ...(part.approval || {}),
          id: approvalId,
          approved: response.approved,
          ...(response.reason !== undefined ? { reason: response.reason } : {})
        }
      }
    })

    return {
      ...msg,
      parts
    }
  })
}

export async function buildTurnExecutionSkillConfig(input: {
  allTools: Record<string, any>
  baseSystemInstruction: string
  skillSelection: ChatSkillSelection
  aiRequireToolApproval?: boolean
  nutritionTrackingEnabled?: boolean
}) {
  const tools = selectToolsForSkills(input.allTools, input.skillSelection.skillIds, {
    useTools: input.skillSelection.useTools
  })
  const selectedToolNames = Object.keys(tools)
  const approvalToolNames = await resolveApprovalToolNamesForSelection(tools, {
    useTools: input.skillSelection.useTools
  })

  return {
    tools,
    selectedToolNames,
    systemInstruction: composeSkillInstructions(
      input.baseSystemInstruction,
      input.skillSelection.skillIds,
      {
        aiRequireToolApproval: input.aiRequireToolApproval,
        nutritionTrackingEnabled: input.nutritionTrackingEnabled,
        useTools: input.skillSelection.useTools,
        approvalToolNames
      }
    )
  }
}

export function stripAssistantToolOutputsWhenCanonicalToolMessagesExist(messages: any[]) {
  const canonicalToolCallIds = new Set<string>()

  for (const message of messages) {
    if (message?.role !== 'tool') continue
    const parts = Array.isArray(message.parts)
      ? message.parts
      : Array.isArray(message.content)
        ? message.content
        : []

    for (const part of parts) {
      const toolCallId = part?.toolCallId || part?.approvalId
      if (toolCallId) {
        canonicalToolCallIds.add(toolCallId)
      }
    }
  }

  if (canonicalToolCallIds.size === 0) {
    return messages
  }

  return messages.map((message) => {
    if (message?.role !== 'assistant' || !Array.isArray(message.parts)) {
      return message
    }

    return {
      ...message,
      parts: message.parts.map((part: any) => {
        if (!part?.type?.startsWith('tool-')) return part
        if (part?.state !== 'output-available') return part
        if (!canonicalToolCallIds.has(part.toolCallId)) return part

        // Drop only the duplicated output, never the call itself. Downgrading to
        // `input-available` makes convertToModelMessages emit the `tool-call` without a
        // second `tool-result`, so the canonical tool message stays the single source of
        // the result. Removing the whole part instead would leave that canonical result
        // orphaned, and transformHistoryToCoreMessages would then drop it too, erasing
        // the entire tool exchange from the model's view of the conversation.
        const { output: _output, ...rest } = part
        return { ...rest, state: 'input-available' }
      })
    }
  })
}

/**
 * The answer to another approval of the same message, or to an earlier attempt of this one, stands
 * between the call and its result, so the normalizer drops the new result. The call and its result
 * are put back at the end, where the model has to react to them.
 */
export function ensureAnsweredToolResult(
  messages: any[],
  answered: { call: any; result?: any; deniedReason?: string } | null
) {
  if (!answered) return messages
  const { toolCallId, toolName, input, providerOptions } = answered.call
  const output =
    answered.deniedReason === undefined
      ? { type: 'json', value: JSON.parse(JSON.stringify(answered.result ?? null)) }
      : { type: 'execution-denied', reason: answered.deniedReason }
  const isCurrent = (part: any) =>
    part.toolCallId === toolCallId &&
    (output.type === 'json'
      ? JSON.stringify(part.output?.value) === JSON.stringify(output.value)
      : part.output?.type === output.type)
  const lastMessage = messages.at(-1)
  if (lastMessage?.role === 'tool' && lastMessage.content.some(isCurrent)) return messages

  // One call can have one result only, so an earlier attempt makes room for this one.
  const others = messages.flatMap((message) => {
    if (!Array.isArray(message.content)) return [message]
    const content = message.content.filter((part: any) => part.toolCallId !== toolCallId)
    if (content.length === message.content.length) return [message]
    return content.length > 0 ? [{ ...message, content }] : []
  })

  const call = {
    type: 'tool-call',
    toolCallId,
    toolName,
    input,
    ...(providerOptions ? { providerOptions } : {})
  }
  const last = others.at(-1)
  const before =
    last?.role !== 'assistant'
      ? []
      : typeof last.content === 'string'
        ? [{ type: 'text', text: last.content }]
        : last.content
  return [
    ...(last?.role === 'assistant' ? others.slice(0, -1) : others),
    { role: 'assistant', content: [...before, call] },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId,
          toolName,
          output
        }
      ]
    }
  ]
}

/** The prepared action that the latest message approves. */
export function findApprovedToolContinuation(messages: any[]) {
  return findAnsweredToolCall(messages, true)
}

function findAnsweredToolCall(messages: any[], approved: boolean) {
  const latestMessage = messages[messages.length - 1]
  if (latestMessage?.role !== 'tool') {
    return null
  }

  const latestParts = Array.isArray(latestMessage?.parts)
    ? latestMessage.parts
    : Array.isArray(latestMessage?.content)
      ? latestMessage.content
      : []

  const approvalPart = latestParts.find(
    (part: any) => part?.type === 'tool-approval-response' && !!part.approved === approved
  )

  if (!approvalPart) {
    return null
  }

  const approvalId = approvalPart.toolCallId || approvalPart.approvalId
  if (!approvalId) {
    return null
  }

  for (let index = messages.length - 2; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue

    const parts = Array.isArray(message?.parts)
      ? message.parts
      : Array.isArray(message?.content)
        ? message.content
        : []

    const matchingPart = parts.find((part: any) => {
      if (!part?.type?.startsWith('tool-')) return false
      const partApprovalId = part?.approval?.id || part?.approvalId || part?.toolCallId
      return partApprovalId === approvalId
    })

    if (!matchingPart) continue

    return {
      toolCallId: approvalId,
      toolName:
        matchingPart.toolName ||
        (typeof matchingPart.type === 'string' ? matchingPart.type.replace('tool-', '') : null),
      args: matchingPart.input || matchingPart.args || {},
      // Carried so the re-persisted call keeps its google thoughtSignature instead of
      // falling back to the skip-validation sentinel on later replays.
      rawToolCall: matchingPart.toolCall
    }
  }

  return null
}

/** Whether the latest message only declines prepared actions. */
export function isDeclinedApproval(messages: any[]) {
  const latestMessage = messages[messages.length - 1]
  if (latestMessage?.role !== 'tool') return false
  const parts = Array.isArray(latestMessage.parts) ? latestMessage.parts : latestMessage.content
  const answers = Array.isArray(parts)
    ? parts.filter((part: any) => part?.type === 'tool-approval-response')
    : []
  return answers.length > 0 && answers.every((part: any) => !part.approved)
}

export function buildApprovedContinuationConfirmation(
  toolName: string,
  result: any,
  locale: UiLocale = 'en',
  args?: any
) {
  const outcome = describeToolOutcome(locale, toolName, result, args)
  if (getToolResultError(result)) return outcome

  const warning = describeToolWarning(locale, result)
  const baseMessage = warning ? `${outcome}\n\n${warning}` : outcome

  const totals = result?.totals
  if (!totals || typeof totals !== 'object') {
    return baseMessage
  }

  if (locale !== 'en') {
    const { calories, carbs, protein, fat, water_ml } = totals
    if (typeof calories !== 'number') return baseMessage
    const text = answerText(locale, 'chat_day_totals', {
      calories: Math.round(calories),
      carbs: Math.round(carbs || 0),
      protein: Math.round(protein || 0),
      fat: Math.round(fat || 0),
      water: Math.round(water_ml || 0)
    })
    return `${baseMessage}\n\n${text}`
  }

  const summaryParts = [
    typeof totals.calories === 'number' ? `${Math.round(totals.calories)} kcal` : null,
    typeof totals.carbs === 'number' ? `${Math.round(totals.carbs)}g carbs` : null,
    typeof totals.protein === 'number' ? `${Math.round(totals.protein)}g protein` : null,
    typeof totals.fat === 'number' ? `${Math.round(totals.fat)}g fat` : null,
    typeof totals.water_ml === 'number' ? `${Math.round(totals.water_ml)}ml water` : null
  ].filter(Boolean)

  return summaryParts.length > 0
    ? `${baseMessage}\n\nUpdated totals: ${summaryParts.join(', ')}.`
    : baseMessage
}

const WRITE_REPAIR_SKILL_IDS = new Set([
  'support',
  'planning_write',
  'workout_update',
  'profile',
  'availability',
  'goals',
  'wellness',
  'nutrition'
])

export function shouldUseWriteRepairPrompt(skillSelection: ChatSkillSelection) {
  return (
    !!skillSelection?.useTools &&
    Array.isArray(skillSelection?.skillIds) &&
    skillSelection.skillIds.some((skillId) => WRITE_REPAIR_SKILL_IDS.has(skillId))
  )
}

export function shouldUseReadRepairPrompt(skillSelection: ChatSkillSelection) {
  return (
    !!skillSelection?.useTools &&
    Array.isArray(skillSelection?.skillIds) &&
    skillSelection.skillIds.length > 0 &&
    !shouldUseWriteRepairPrompt(skillSelection)
  )
}

export function buildWriteRepairSystemInstruction(systemInstruction: string) {
  return `${systemInstruction}

## Empty-Response Repair Rules

- This is a retry after an invalid empty response on a tool-enabled write turn.
- You must do exactly one of the following:
- Emit the relevant tool call now if the user has already provided enough information.
- Ask exactly one blocking clarification question if one concrete missing detail prevents the tool call.
- Do not answer with general prose, summaries, fake approval text, or unsupported free text.
- Do not say that something was prepared, created, updated, deleted, or ready for approval unless the matching tool call is emitted in this turn.`
}

export function buildReadRepairSystemInstruction(systemInstruction: string) {
  return `${systemInstruction}

## Empty-Response Repair Rules

- This is a retry after an invalid empty response on a tool-enabled read turn.
- Call the needed read tools if you still lack facts, then you MUST produce a clear textual answer for the athlete.
- Do not end the turn with only tool calls and no assistant text.
- Prefer a concise coaching summary over dumping raw tool JSON.
- Write a prose coaching reply the athlete can read without tables or UI cards. Lead with the answer, then 3-6 short bullets with numbers.
- If get_workout_analysis shows aiAnalysisStatus NOT_STARTED, PENDING, PROCESSING, or FAILED, say that clearly and summarize available metrics from get_workout_details.
- If tools already answered the question, summarize the key guidance now.`
}

/** Whether a text before a tool call in the last step is an answer and doesn't only announce it. */
function isWholeAnswer(text: string) {
  // Chinese and Japanese need far fewer characters
  return text.trim().length >= (/[\u3040-\u30ff\u4e00-\u9fff]/.test(text) ? 70 : 200)
}

/** For the step after the last allowed one, in which the model can't call tools any more. */
export function buildLastStepSystemInstruction(systemInstruction: string) {
  return `${systemInstruction}

## Last Step Rules

- No tool can be called any more in this turn. Do not emit a tool call.
- Write the reply for the athlete now, from what the tools already returned.
- If something is missing or was not done, say so in one sentence.`
}

/** Results of one step. A call that failed is a `tool-error`, which the SDK leaves out of `toolResults`. */
function collectStepToolResults(content: readonly any[] = []) {
  // The SDK gives the model the same reasons in the next step, but keeps the error with the call.
  const errors = new Map(
    content.flatMap((part) => (part.type === 'tool-call' ? [[part.toolCallId, part.error]] : []))
  )
  return content.flatMap((part) => {
    if (part.type !== 'tool-result' && part.type !== 'tool-error') return []
    const { toolCallId, toolName, input } = part
    const invalidInput =
      part.type === 'tool-error' && describeInvalidInput(errors.get(part.toolCallId))
    const result =
      part.type === 'tool-result'
        ? part.output
        : {
            success: false,
            error: TOOL_FAILED_MESSAGE,
            ...(invalidInput && { invalid_input: invalidInput })
          }
    return [{ toolCallId, toolName, args: input, result }]
  })
}

/** Calls that wait for the athlete. A call without a result can also be one that failed. */
function collectPendingApprovals(content: readonly any[] = []) {
  return content
    .filter((part) => part.type === 'tool-approval-request' && !part.isAutomatic)
    .map(({ toolCall }) => ({
      toolCallId: toolCall.toolCallId,
      toolName: toolCall.toolName,
      args: toolCall.input
    }))
}

function truncateFallbackText(value: string, maxChars: number) {
  const trimmed = value.trim()
  if (trimmed.length <= maxChars) return trimmed
  return `${cutAtCharacters(trimmed, maxChars - 3).trimEnd()}...`
}

function getToolResultPayload(toolResult: any) {
  return toolResult?.result ?? toolResult?.output ?? toolResult?.response ?? null
}

function isSuccessfulToolResult(toolResult: any) {
  const payload = getToolResultPayload(toolResult)
  return !!payload && !getToolResultError(payload)
}

export function hasSuccessfulMutatingToolResult(toolResults: any[]) {
  return (toolResults || []).some(
    (toolResult) =>
      isMutatingChatTool(toolResult?.toolName || toolResult?.name || '') &&
      isSuccessfulToolResult(toolResult)
  )
}

export function shouldRetryEmptyToolResponse(attemptIndex: number, toolResults: any[]) {
  return attemptIndex === 0 && !hasSuccessfulMutatingToolResult(toolResults)
}

function formatDurationSeconds(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return `${Math.round(value / 60)} min`
}

function buildWorkoutDetailsFallback(details: any): string | null {
  if (!details || typeof details !== 'object') return null

  const title = details.title || details.name
  if (!title) return null

  const lines = [`## ${title}`]
  const metadata = [
    details.date ? `Date: ${details.date}` : null,
    details.type ? `Type: ${details.type}` : null,
    formatDurationSeconds(details.durationSec),
    typeof details.tss === 'number' ? `TSS: ${Math.round(details.tss)}` : null,
    typeof details.intensity === 'number'
      ? `Intensity: ${Math.round(details.intensity * (details.intensity <= 2 ? 100 : 1))}%`
      : null,
    typeof details.rpe === 'number' ? `RPE: ${details.rpe}/10` : null
  ].filter(Boolean)
  if (metadata.length > 0) lines.push('', metadata.join(' · '))

  const description = details.notes || details.description
  if (typeof description === 'string' && description.trim()) {
    lines.push('', truncateFallbackText(description, 1_500))
  }

  return lines.join('\n')
}

function buildAvailabilityFallback(payload: any): string | null {
  if (typeof payload?.message === 'string' && !Array.isArray(payload?.availability)) {
    return payload.message.trim()
  }
  if (!Array.isArray(payload?.availability)) return null

  const lines = ['## Training availability']
  for (const day of payload.availability.slice(0, 7)) {
    const slots = Array.isArray(day?.slots)
      ? day.slots
          .slice(0, 4)
          .map((slot: any) => {
            const time = slot?.startTime ? `${slot.startTime}` : ''
            const duration = typeof slot?.duration === 'number' ? `${slot.duration} min` : ''
            return [slot?.name, time, duration].filter(Boolean).join(' · ')
          })
          .filter(Boolean)
      : []
    lines.push(`- **${day?.day || 'Day'}:** ${slots.length > 0 ? slots.join('; ') : 'No slots'}`)
  }
  return lines.join('\n')
}

function buildWorkoutListFallback(toolName: string, payload: any, locale: UiLocale): string | null {
  const workouts = Array.isArray(payload) ? payload : payload?.workouts
  if (!Array.isArray(workouts)) return null

  const heading = toolName.includes('planned') ? '## Planned workouts' : '## Workouts'
  if (workouts.length === 0) return `${heading}\n\n${answerText(locale, 'chat_no_workouts')}`

  const lines = [heading]
  const listed = workouts.slice(0, 8)
  // The tool can have returned only a part of the matches
  const count = typeof payload?.total === 'number' ? payload.total : workouts.length
  if (count > listed.length) {
    lines.push(answerText(locale, 'chat_list_partial', { shown: listed.length, count }))
  }
  for (const workout of listed) {
    const metadata = [
      workout?.date,
      workout?.time,
      workout?.sport || workout?.type,
      typeof workout?.duration === 'number'
        ? formatDurationSeconds(workout.duration)
        : workout?.duration,
      typeof workout?.tss === 'number' ? `TSS ${Math.round(workout.tss)}` : null
    ].filter(Boolean)
    lines.push(
      `- **${workout?.title || 'Workout'}**${metadata.length ? ` — ${metadata.join(' · ')}` : ''}`
    )
  }
  return lines.join('\n')
}

/** Averages of the whole period, and of its older and newer half. `metrics` is newest first. */
function describeWellnessTrend(metrics: any[]) {
  const half = Math.floor(metrics.length / 2)
  const fields: Array<[string, (metric: any) => unknown, string]> = [
    ['recovery', (metric) => metric?.recovery?.recovery_score, ''],
    ['HRV', (metric) => metric?.recovery?.hrv, ''],
    ['sleep', (metric) => metric?.sleep?.hours, 'h'],
    ['fatigue', (metric) => metric?.subjective?.fatigue, '']
  ]
  return fields
    .flatMap(([label, read, unit]) => {
      const average = (rows: any[]) => {
        const values = rows.map(read).filter((value) => typeof value === 'number') as number[]
        if (values.length === 0) return null
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length
        return `${Math.round(mean * 10) / 10}${unit}`
      }
      const all = average(metrics)
      if (!all) return []
      const older = average(metrics.slice(-half))
      const newer = average(metrics.slice(0, half))
      return [`${label} ${all}${older && newer ? ` (${older} → ${newer})` : ''}`]
    })
    .join(' · ')
}

function buildWellnessMetricsFallback(payload: any, locale: UiLocale): string | null {
  if (!Array.isArray(payload?.metrics)) return null
  if (payload.metrics.length === 0) return answerText(locale, 'chat_no_wellness')

  const lines = ['## Wellness metrics']
  // Newest first, so the end of the list is the start of the period
  const count = payload.metrics.length
  if (count > 7) {
    lines.push(
      answerText(locale, 'chat_wellness_partial', {
        shown: 7,
        count,
        start: payload.metrics[count - 1]?.date,
        end: payload.metrics[0]?.date
      })
    )
    const trend = describeWellnessTrend(payload.metrics)
    if (trend) lines.push(answerText(locale, 'chat_wellness_trend', { values: trend }))
  }
  for (const metric of payload.metrics.slice(0, 7)) {
    const values = [
      typeof metric?.recovery?.recovery_score === 'number'
        ? `recovery ${metric.recovery.recovery_score}`
        : null,
      typeof metric?.recovery?.hrv === 'number' ? `HRV ${metric.recovery.hrv}` : null,
      typeof metric?.sleep?.hours === 'number' ? `sleep ${metric.sleep.hours}h` : null,
      typeof metric?.subjective?.fatigue === 'number'
        ? `fatigue ${metric.subjective.fatigue}`
        : null
    ].filter(Boolean)
    lines.push(
      `- **${metric?.date || 'Date'}:** ${values.length ? values.join(' · ') : 'No values'}`
    )
  }
  return lines.join('\n')
}

/** Changes of one planned session each, so that several of them are all worth a line. */
const SESSION_TOOLS = new Set([
  'create_planned_workout',
  'update_planned_workout',
  'reschedule_planned_workout',
  'skip_planned_workout',
  'delete_planned_workout',
  'delete_workout'
])
const STEP_TOOLS = new Set([
  'generate_planned_workout_structure',
  'set_planned_workout_structure',
  'patch_planned_workout_structure',
  'adjust_planned_workout'
])

interface SavedChange {
  toolName: string
  args: any
  result: any
}

const sessionDate = ({ args, result }: SavedChange) =>
  result?.date || args?.new_date || args?.date || args?.current_date

const sessionLabel = (change: SavedChange) =>
  [sessionDate(change), change.result?.title || change.args?.title].filter(Boolean).join(' ')

const sessionKey = (change: SavedChange) =>
  change.result?.workout_id || change.args?.workout_id || sessionLabel(change)

const lacksSteps = ({ result }: SavedChange) =>
  Boolean(
    result?.structure_error ||
    result?.structure_generation === 'failed' ||
    result?.structure_generation_skipped_reason
  )

/** A later change of the same session can have added the steps that were missing. */
function withRepairedSteps(change: SavedChange, index: number, all: SavedChange[]): SavedChange {
  const isRepaired =
    lacksSteps(change) &&
    all
      .slice(index + 1)
      .some(
        (later) =>
          STEP_TOOLS.has(later.toolName) && later.args?.workout_id === change.result.workout_id
      )
  if (!isRepaired) return change
  const {
    structure_error: _error,
    structure_generation: _generation,
    structure_generation_skipped_reason: _reason,
    workout_saved: _saved,
    message: _message,
    ...result
  } = change.result
  return { ...change, result }
}

/** One reason for each week or run: a later one has the newer numbers. */
function loadReasonsOf(changes: SavedChange[]) {
  const reasons = new Map<string, string>()
  for (const { result } of changes) {
    for (const reason of loadWarningReasons(result?.training_load_warning)) {
      const match = findServerMessage(reason)
      reasons.set(`${match?.code}:${match?.params?.week ?? match?.params?.minutes}`, reason)
    }
  }
  return [...reasons.values()]
}

/** Every saved session and every part that is missing, when no model says what was done. */
function describeSavedChanges(saved: SavedChange[], locale: UiLocale) {
  const changes = saved.map(withRepairedSteps)
  const sessions = changes.filter(({ toolName }) => SESSION_TOOLS.has(toolName))
  const hasSeveral = new Set(sessions.map(sessionKey)).size > 1
  const shown = changes.filter(
    (change, index) =>
      index === changes.length - 1 ||
      lacksSteps(change) ||
      (hasSeveral && SESSION_TOOLS.has(change.toolName))
  )
  const outcomes = shown.map((change) => {
    const { training_load_warning: _warning, ...result } = change.result
    const text = buildApprovedContinuationConfirmation(change.toolName, result, locale, change.args)
    if (shown.length === 1) return text
    const label = SESSION_TOOLS.has(change.toolName) ? sessionLabel(change) : ''
    return `- ${label ? `${label}: ` : ''}${text.replace(/\n+/g, ' ')}`
  })
  const warning = describeLoadWarning(locale, loadReasonsOf(changes))
  return [outcomes.join('\n'), warning].filter(Boolean).join('\n\n')
}

function buildMutationConfirmation(toolResults: any[], locale: UiLocale): string | null {
  const saved: SavedChange[] = []
  let failed: FailedChange[] = []
  for (const toolResult of toolResults) {
    const toolName = toolResult?.toolName || toolResult?.name || ''
    if (!isMutatingChatTool(toolName)) continue
    const change = { toolName, args: toolResult?.args }
    if (!isSuccessfulToolResult(toolResult)) {
      failed.push(change)
      continue
    }
    failed = failed.flatMap((failure) => leftAfterRepair(failure, change) ?? [])
    saved.push({ ...change, result: getToolResultPayload(toolResult) })
  }
  if (saved.length === 0) return null

  const confirmation = describeSavedChanges(saved, locale)
  if (failed.length === 0) return confirmation

  const describeStep = ({ toolName, args }: FailedChange) => {
    const label = SESSION_TOOLS.has(toolName) ? sessionLabel({ toolName, args, result: null }) : ''
    return `${toolLabel(locale, toolName)}${label ? ` (${label})` : ''}`
  }
  const steps = [...new Set(failed.map(describeStep))].join(', ')
  return `${confirmation}\n\n${answerText(locale, 'chat_part_failed', { steps })}`
}

function buildWorkoutAnalysisFallback(analysis: any, locale: UiLocale): string | null {
  const structured =
    analysis?.aiAnalysisJson &&
    typeof analysis.aiAnalysisJson === 'object' &&
    !Array.isArray(analysis.aiAnalysisJson)
      ? analysis.aiAnalysisJson
      : null
  const summary =
    typeof structured?.executive_summary === 'string'
      ? structured.executive_summary.trim()
      : typeof analysis?.overallQualityExplanation === 'string'
        ? analysis.overallQualityExplanation.trim()
        : ''
  const markdown = typeof analysis?.aiAnalysis === 'string' ? analysis.aiAnalysis.trim() : ''
  const status =
    typeof analysis?.aiAnalysisStatus === 'string' ? analysis.aiAnalysisStatus.toUpperCase() : ''

  if (!summary && !markdown && !structured) {
    if (!status || status === 'COMPLETED') return null

    const title = analysis?.title || 'Workout'
    const dateLine = analysis?.date ? ` (${analysis.date})` : ''
    const params = { title: `**${title}**${dateLine}` }
    if (status === 'PENDING' || status === 'PROCESSING' || status === 'IN_PROGRESS') {
      return answerText(locale, 'chat_analysis_running', params)
    }
    if (status === 'FAILED') return answerText(locale, 'chat_analysis_failed', params)
    if (status === 'NOT_STARTED') return answerText(locale, 'chat_analysis_missing', params)
    return null
  }

  const title = analysis?.title || structured?.title || 'Workout analysis'
  const lines = [`## ${title}`]
  if (analysis?.date) lines.push('', `Date: ${analysis.date}`)
  const isOutdated = isAnalysisOutdated({ ...analysis, aiAnalysisStatus: status })
  if (isOutdated) {
    lines.push('', answerText(locale, 'chat_analysis_outdated'))
  }
  if (summary) lines.push('', summary)

  // The scores of an outdated analysis are withdrawn.
  const scores = (!isOutdated && structured?.scores) || {}
  const scoreEntries = [
    ['Overall', analysis?.overallScore ?? scores.overall],
    ['Technical', analysis?.technicalScore ?? scores.technical],
    ['Effort', analysis?.effortScore ?? scores.effort],
    ['Pacing', analysis?.pacingScore ?? scores.pacing],
    ['Execution', analysis?.executionScore ?? scores.execution]
  ].filter((entry) => typeof entry[1] === 'number')
  if (scoreEntries.length > 0) {
    lines.push('', scoreEntries.map(([label, value]) => `${label}: ${value}/10`).join(' · '))
  }

  const strengths = Array.isArray(structured?.strengths) ? structured.strengths.slice(0, 3) : []
  if (strengths.length > 0) {
    lines.push('', '**Strengths**', ...strengths.map((item: unknown) => `- ${String(item)}`))
  }

  const weaknesses = Array.isArray(structured?.weaknesses) ? structured.weaknesses.slice(0, 3) : []
  if (weaknesses.length > 0) {
    lines.push(
      '',
      '**Areas to improve**',
      ...weaknesses.map((item: unknown) => `- ${String(item)}`)
    )
  }

  const recommendations = Array.isArray(structured?.recommendations)
    ? structured.recommendations.slice(0, 3)
    : []
  if (recommendations.length > 0) {
    lines.push('', '**Recommendations**')
    for (const recommendation of recommendations) {
      if (typeof recommendation === 'string') {
        lines.push(`- ${truncateFallbackText(recommendation, 320)}`)
        continue
      }

      const recommendationTitle = recommendation?.title || 'Recommendation'
      const description =
        typeof recommendation?.description === 'string'
          ? truncateFallbackText(recommendation.description, 320)
          : ''
      lines.push(`- **${recommendationTitle}:**${description ? ` ${description}` : ''}`)
    }
  }

  if (!summary && markdown) {
    lines.push('', truncateFallbackText(markdown, 6_000))
  }

  return lines.join('\n')
}

/** "10 min", or "1:30" where whole minutes would change the step. */
function formatStepDuration(durationSeconds: number) {
  const total = Math.round(durationSeconds)
  if (total % 60 === 0) return `${total / 60} min`
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function buildEmptyResponseFallbackFromToolResults(
  toolResults: any[],
  locale: UiLocale = 'en'
): string | null {
  const latestByName = new Map<string, any>()

  for (const toolResult of toolResults || []) {
    const toolName = toolResult?.toolName || toolResult?.name
    const payload = getToolResultPayload(toolResult)
    if (!toolName || !payload || payload.error || payload.success === false) continue
    latestByName.set(toolName, payload)
  }

  const workoutAnalysisFallback = buildWorkoutAnalysisFallback(
    latestByName.get('get_workout_analysis'),
    locale
  )
  if (workoutAnalysisFallback) return workoutAnalysisFallback

  const mutationConfirmation = buildMutationConfirmation(toolResults || [], locale)
  if (mutationConfirmation) return mutationConfirmation

  const workoutDetailsFallback = buildWorkoutDetailsFallback(
    latestByName.get('get_workout_details')
  )
  if (workoutDetailsFallback) return workoutDetailsFallback

  const availabilityFallback = buildAvailabilityFallback(
    latestByName.get('get_training_availability')
  )
  if (availabilityFallback) return availabilityFallback

  for (const toolName of [
    'get_planned_workouts',
    'search_planned_workouts',
    'get_recent_workouts',
    'search_workouts'
  ]) {
    const workoutListFallback = buildWorkoutListFallback(
      toolName,
      latestByName.get(toolName),
      locale
    )
    if (workoutListFallback) return workoutListFallback
  }

  const wellnessFallback = buildWellnessMetricsFallback(
    latestByName.get('get_wellness_metrics'),
    locale
  )
  if (wellnessFallback) return wellnessFallback

  for (const payload of [...latestByName.values()].reverse()) {
    if (typeof payload?.message === 'string' && payload.message.trim()) {
      return truncateFallbackText(payload.message, 1_500)
    }
  }

  const details = latestByName.get('get_planned_workout_details')
  const structure = latestByName.get('get_planned_workout_structure')
  if (!details && !structure) return null

  const title = details?.title || structure?.title || 'Planned workout'
  const type = details?.type || structure?.type
  const date = details?.date || structure?.date
  const durationMinutes = details?.duration_minutes || structure?.duration_minutes
  const tss = details?.tss
  const description = typeof details?.description === 'string' ? details.description.trim() : ''

  const lines = [
    'I recovered your planned session details after a temporary reply issue:',
    '',
    `**${title}**${type ? ` (${type})` : ''}`
  ]

  const meta = [
    date ? `Date: ${date}` : null,
    typeof durationMinutes === 'number' ? `Duration: ${durationMinutes} min` : null,
    typeof tss === 'number' ? `TSS: ${tss}` : null
  ].filter(Boolean)
  if (meta.length > 0) lines.push(meta.join(' · '))
  if (description) {
    lines.push('', description)
  }

  const steps = structure?.structured_workout?.steps
  if (Array.isArray(steps) && steps.length > 0) {
    lines.push('', 'Key focus by step:')
    for (const step of steps.slice(0, 8)) {
      const name = step?.name || step?.type || 'Step'
      const mins =
        typeof step?.durationSeconds === 'number' ? formatStepDuration(step.durationSeconds) : null
      const cue =
        typeof step?.targetSplit === 'string' && step.targetSplit.trim()
          ? truncateFallbackText(step.targetSplit, 160)
          : null
      lines.push(`- ${name}${mins ? ` (${mins})` : ''}${cue ? `: ${cue}` : ''}`)
    }
  }

  lines.push('', 'Ask again if you want more specific cues for this session.')
  return lines.join('\n')
}

export function getHardcodedChatProviderOptions(modelType: 'flash' | 'pro', modelId: string) {
  if (modelType === 'pro') {
    return buildGoogleProviderOptions(modelId, 'high', 0)
  }

  return buildGoogleProviderOptions(modelId, 'low', 2000)
}

export function shouldScheduleChatRoomSummary(input: {
  roomName?: string | null
  roomMetadata?: Record<string, any> | null
  newMessages?: { content: string | null }[]
}) {
  const roomName = input.roomName?.trim()
  const roomMetadata = input.roomMetadata || {}

  const needsTitleGeneration =
    !roomName || roomName === 'New Chat' || !roomMetadata.titleGeneratedAt
  const needsSummaryGeneration =
    !roomMetadata.historySummary || !roomMetadata.lastSummarizedMessageId

  const newMessages = input.newMessages || []
  const estimatedNewTokens = newMessages.reduce(
    (sum, message) =>
      sum + (typeof message.content === 'string' ? Math.ceil(message.content.length / 4) : 0),
    0
  )

  return (
    needsTitleGeneration ||
    needsSummaryGeneration ||
    newMessages.length >= 12 ||
    estimatedNewTokens >= 1000
  )
}

export async function scheduleChatRoomSummaryIfNeeded(input: {
  roomId: string
  userId: string
  roomName?: string | null
  roomMetadata?: Record<string, any> | null
}) {
  if (!shouldScheduleChatRoomSummary(input)) {
    // Match summarize-chat's next incremental batch, rather than lifetime room size.
    const cursor = await prisma.chatMessage.findUnique({
      where: { id: input.roomMetadata!.lastSummarizedMessageId },
      select: { createdAt: true }
    })
    const newMessages = await prisma.chatMessage.findMany({
      where: {
        roomId: input.roomId,
        ...(cursor ? { createdAt: { gt: cursor.createdAt } } : {})
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: { content: true }
    })
    if (!shouldScheduleChatRoomSummary({ ...input, newMessages })) {
      return false
    }
  }

  await dispatchTask('summarize-chat', {
    roomId: input.roomId,
    userId: input.userId
  })

  return true
}

export async function executeChatTurn(turnId: string, expectedRunId?: string | null) {
  const turn = await prisma.chatTurn.findUnique({
    where: { id: turnId },
    include: {
      room: {
        select: {
          metadata: true,
          deletedAt: true,
          name: true,
          _count: { select: { messages: true } }
        }
      }
    }
  })

  if (!turn || turn.room.deletedAt) {
    return { success: false, error: 'Turn not found or room deleted.' }
  }
  const activeTurn = turn

  const failBeforeExecution = async (reason: string, quotaExceeded = false) => {
    const failure = { finishedAt: new Date(), failureReason: reason }

    if (expectedRunId) {
      const update = await chatTurnService
        .updateStatusIfOwned(turn.id, expectedRunId, CHAT_TURN_STATUS.FAILED, failure)
        .catch(() => null)
      // Another run has the turn by now and answers it.
      if (update?.count === 0) return
    } else {
      await chatTurnService
        .updateStatus(turn.id, CHAT_TURN_STATUS.FAILED, failure)
        .catch(() => null)
    }

    await sendToUser(turn.userId, {
      type: 'chat_turn_status',
      roomId: turn.roomId,
      turnId: turn.id,
      status: CHAT_TURN_STATUS.FAILED,
      reason: 'turn_failed',
      failureReason: reason,
      quotaExceeded
    }).catch(() => null)
  }

  // Saved together with the start of the execution below, so only the owning run stores it.
  const resolvedRequest = await chatTurnService
    .resolveExecutionRequest(turn)
    .catch(async (error: unknown) => {
      await failBeforeExecution('Chat turn failed before execution.')
      throw error
    })
  if (resolvedRequest) {
    turn.metadata = chatTurnService.mergeTurnMetadata(turn, {
      request: resolvedRequest
    }) as typeof turn.metadata
  }

  const requestSnapshot = chatTurnService.getRequestSnapshot(turn)
  // Signed for this run only: the stored request keeps the plain addresses.
  const submittedMessages = await signChatMessages(
    Array.isArray(requestSnapshot.messages) ? requestSnapshot.messages : [],
    turn.userId,
    { required: true }
  ).catch(async (error: unknown) => {
    await failBeforeExecution('The attachments could not be opened.')
    throw error
  })
  const lastMessage = submittedMessages[submittedMessages.length - 1]
  const messageParts = Array.isArray(lastMessage?.parts)
    ? lastMessage.parts
    : typeof lastMessage?.content === 'string'
      ? [{ type: 'text', text: lastMessage.content }]
      : Array.isArray(lastMessage?.content)
        ? lastMessage.content
        : []

  const attachedFiles = [
    ...messageParts
      .filter((part: any) => part?.type === 'file' && part?.url && part?.mediaType)
      .map((part: any) => ({
        url: part.url,
        mediaType: part.mediaType,
        filename: part.filename
      })),
    ...(Array.isArray(requestSnapshot.files) ? requestSnapshot.files : [])
  ].filter(
    (file: any, index: number, array: any[]) =>
      file?.url &&
      file?.mediaType &&
      index === array.findIndex((candidate) => candidate?.url === file.url)
  )

  const content =
    requestSnapshot.content ||
    (typeof lastMessage?.content === 'string'
      ? lastMessage.content
      : messageParts
          .filter((p: any) => p?.type === 'text' && typeof p.text === 'string')
          .map((p: any) => p.text)
          .join(''))
  const actorUserId =
    requestSnapshot.coachingContext?.actorUserId &&
    requestSnapshot.coachingContext.actorUserId !== turn.userId
      ? requestSnapshot.coachingContext.actorUserId
      : turn.userId

  const startedAt = new Date()
  const executionStartedAtMs = Date.now()
  let currentPhase = 'preflight'
  let slowResponseRecorded = false
  let firstVisibleOutputAt: Date | null = null
  let firstOutputLatencyMs: number | null = null
  let terminalTimeoutReason: string | null = null
  let terminalFailureReason: string | null = null
  let answerLocale: UiLocale = 'en'
  const executionAbortController = new AbortController()
  const executionHost = {
    deploymentId:
      process.env.RENDER_GIT_COMMIT ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.TRIGGER_DEPLOYMENT_ID ||
      'unknown',
    serviceId: process.env.RENDER_SERVICE_ID || process.env.FLY_APP_NAME || 'app-worker',
    processId: process.pid
  }

  const readHistoryMessages = async () =>
    stripAssistantToolOutputsWhenCanonicalToolMessagesExist(
      normalizeMessagesForSdk(await denyCancelledApproval(turn.roomId, submittedMessages))
    )

  // The request that prepared an action already used an allowance, so carrying out or declining it
  // needs none. It then ends without a new answer from the model.
  let quotaError: unknown
  try {
    try {
      await checkQuota(turn.userId, 'chat', {
        reserved: await countOpenChatTurns(turn.userId, { before: turn })
      })
    } catch (error: any) {
      if (error?.statusCode !== 429) throw error
      const history = await readHistoryMessages()
      // The request is asked about a refusal: an approval of a cancelled draft is not one.
      if (!findApprovedToolContinuation(history) && !isDeclinedApproval(submittedMessages)) {
        throw error
      }
      quotaError = error
    }
  } catch (error: any) {
    const reason =
      error?.statusCode === 429
        ? error?.message || 'Chat quota exceeded.'
        : error instanceof Error
          ? error.message
          : 'Chat turn failed before execution.'
    await failBeforeExecution(reason, error?.statusCode === 429)

    throw error
  }

  const executionRunId = expectedRunId || turn.runId
  const startedTurn = await chatTurnService.tryStartExecution(turn.id, executionRunId, {
    startedAt,
    finishedAt: null,
    failureReason: null,
    metadata: chatTurnService.mergeTurnMetadata(turn, {
      timeoutReason: null,
      slowResponse: false,
      firstOutputLatencyMs: null,
      executionDurationMs: null,
      executionPhase: currentPhase,
      executionHost
    })
  })
  if (!startedTurn) {
    console.warn(
      '[ChatTurn] Execution start skipped because another runner already owns the turn.',
      {
        turnId: activeTurn.id,
        expectedRunId: expectedRunId || turn.runId || null
      }
    )
    return {
      success: false,
      skipped: true,
      reason: 'execution_already_started'
    }
  }
  const ownedRunId = executionRunId!
  await chatTurnService.recordEvent(turn.id, CHAT_TURN_EVENT_TYPE.TURN_STARTED, {
    roomId: turn.roomId,
    userMessageId: turn.userMessageId,
    runId: ownedRunId,
    executionHost
  } as any)

  const heartbeatTimer = setInterval(() => {
    void chatTurnService
      .heartbeatWithTelemetry(turn.id, ownedRunId, {
        executionPhase: currentPhase,
        heartbeatPhaseAt: new Date().toISOString(),
        executionHost
      })
      .then((result) => {
        if (result.count === 0 && !executionAbortController.signal.aborted) {
          terminalFailureReason = 'Turn ownership changed during execution.'
          executionAbortController.abort(terminalFailureReason)
        }
      })
      .catch((error) => {
        console.error('[ChatTurn] Heartbeat keepalive failed:', {
          turnId: activeTurn.id,
          runId: ownedRunId,
          error
        })
      })
  }, CHAT_TURN_HEARTBEAT_INTERVAL_MS)

  const stopForTimeout = () => {
    if (executionAbortController.signal.aborted) return
    terminalTimeoutReason = firstVisibleOutputAt
      ? CHAT_TURN_TIMEOUT_REASON.EXECUTION_TIMEOUT
      : CHAT_TURN_TIMEOUT_REASON.FIRST_OUTPUT_TIMEOUT
    terminalFailureReason = getTimeoutFailureMessage(terminalTimeoutReason)
    executionAbortController.abort(terminalFailureReason)
  }
  // An answer with several tool steps can take longer than the limit, so only a pause that long
  // ends it. The total limit frees the worker in any case.
  let executionTimeoutTimer = setTimeout(stopForTimeout, CHAT_TURN_EXECUTION_TIMEOUT_LIMIT_MS)
  const totalTimeoutTimer = setTimeout(stopForTimeout, CHAT_TURN_TOTAL_TIMEOUT_LIMIT_MS)
  const markProgress = () => {
    clearTimeout(executionTimeoutTimer)
    executionTimeoutTimer = setTimeout(stopForTimeout, CHAT_TURN_EXECUTION_TIMEOUT_LIMIT_MS)
  }

  let slowResponseTimer: ReturnType<typeof setTimeout> | undefined
  let textDeltaFlushTimer: ReturnType<typeof setTimeout> | null = null
  const clearExecutionTimers = () => {
    clearInterval(heartbeatTimer)
    clearTimeout(executionTimeoutTimer)
    clearTimeout(totalTimeoutTimer)
    if (slowResponseTimer !== undefined) {
      clearTimeout(slowResponseTimer)
    }
    if (textDeltaFlushTimer !== null) {
      clearTimeout(textDeltaFlushTimer)
      textDeltaFlushTimer = null
    }
  }

  return await (async () => {
    try {
      const [earlyUsage, draft, athleteContextResult] = await Promise.all([
        chatTurnService.startLlmUsage(turn.id, turn.userId, content || ''),
        chatTurnService.createAssistantDraft({
          turnId: turn.id,
          roomId: turn.roomId,
          status: CHAT_TURN_STATUS.RUNNING,
          runId: ownedRunId,
          existingMessageId: turn.assistantMessageId
        }),
        buildAthleteContext(turn.userId, {
          includeDomainToolInstructions: false
        })
      ])

      const {
        systemInstruction: baseSystemInstruction,
        userProfile: contextUserProfile,
        aiSettings: contextAiSettings
      } = athleteContextResult
      answerLocale = chatAnswerLocale(contextUserProfile)
      ensureTurnNotAborted()
      const [timezone, aiSettings] = await Promise.all([
        contextUserProfile?.timezone
          ? Promise.resolve(contextUserProfile.timezone)
          : getUserTimezone(turn.userId),
        contextAiSettings ? Promise.resolve(contextAiSettings) : getUserAiSettings(turn.userId)
      ])
      ensureTurnNotAborted()
      const roomMetadata = (turn.room.metadata as any) || {}

      const [instructionWithMemory, opSettings, routedSkillSelection] = await Promise.all([
        composeChatSystemInstruction({
          userId: turn.userId,
          roomId: turn.roomId,
          roomMetadata,
          memoryEnabled: aiSettings.aiMemoryEnabled,
          baseSystemInstruction
        }),
        getLlmOperationSettings(turn.userId, 'chat', aiSettings?.aiModelPreference),
        classifyChatSkills({
          userId: turn.userId,
          turnId: turn.id,
          messages: submittedMessages,
          roomMetadata,
          requireToolApproval: !!aiSettings?.aiRequireToolApproval,
          nutritionTrackingEnabled: aiSettings?.nutritionTrackingEnabled !== false,
          abortSignal: executionAbortController.signal
        })
      ])
      ensureTurnNotAborted()

      let finalSystemInstruction = instructionWithMemory

      // When the athlete said it: a retry runs later than its message was written
      const messageSentAt =
        readSentAt(submittedMessages.findLast((message) => message?.role === 'user')) ??
        turn.createdAt

      const google = createGeminiProvider()
      const modelName = opSettings.modelId
      const allTools = getToolsWithContext(turn.userId, timezone, aiSettings, turn.roomId, {
        turnId: turn.id,
        lineageId: turn.lineageId,
        roomId: turn.roomId,
        userId: turn.userId,
        actorUserId,
        // After an approval, the message that asked for the change
        messageSentAt
      })
      const skillSelection = expandSkillSelectionForRequest(routedSkillSelection, content || '')
      ensureTurnNotAborted()
      const { tools, selectedToolNames, systemInstruction } = await buildTurnExecutionSkillConfig({
        allTools: askBeforeAddingAgain(allTools, lastMessage?.metadata?.keptAdditions),
        baseSystemInstruction: finalSystemInstruction,
        skillSelection,
        aiRequireToolApproval: !!aiSettings?.aiRequireToolApproval,
        nutritionTrackingEnabled: aiSettings?.nutritionTrackingEnabled !== false
      })
      finalSystemInstruction = systemInstruction
      const availableToolNames = selectedToolNames

      const skillSelectionMetadata = {
        skillIds: skillSelection.skillIds,
        confidence: skillSelection.confidence,
        useTools: skillSelection.useTools,
        extractMemories: !!skillSelection.extractMemories,
        memoryReason: skillSelection.memoryReason || null,
        usedFallback: !!skillSelection.usedFallback,
        source: skillSelection.source || 'router',
        reason: skillSelection.reason || null,
        selectedToolNames,
        requestHistoryMessageCount: submittedMessages.length,
        requestHistoryEstimatedTokens: estimateTokenCount(submittedMessages)
      }

      const runningUpdate = await chatTurnService.updateStatusIfOwned(
        turn.id,
        ownedRunId,
        CHAT_TURN_STATUS.RUNNING,
        {
          metadata: chatTurnService.mergeTurnMetadata(turn, {
            timeoutReason: null,
            slowResponse: false,
            firstOutputLatencyMs: null,
            executionDurationMs: null,
            executionPhase: currentPhase,
            skillSelection: skillSelectionMetadata
          })
        }
      )
      if (runningUpdate.count === 0) {
        throw createAbortError('Turn ownership changed before model execution.')
      }

      const historyToolCalls = new Map<string, any>()
      const currentTurnToolCalls = new Map<string, any>()
      const allToolResults: any[] = []

      let assistantText = ''
      let persistedText = draft.content || ' '
      let lastPersistAt = 0
      let draftMetadataSynced = false
      let lastPersistedToolCallCount = 0
      let lastPersistedToolResultCount = 0
      let pendingTextDelta = ''
      let pendingTextDeltaStatus: string = CHAT_TURN_STATUS.STREAMING
      let firstDeltaSent = false
      let textDeltaFlushChain: Promise<void> = Promise.resolve()
      let latestUsage: any = null
      const persistToolResultMessages = async (toolResults: any[]) => {
        if (!toolResults.length) return

        const canonicalParts = toolResults.map((toolResult: any) => ({
          type: 'tool-result',
          toolCallId: toolResult.toolCallId,
          toolName: toolResult.toolName,
          result: toolResult.result
        }))

        await chatTurnService.upsertToolResultMessage({
          turnId: turn.id,
          roomId: turn.roomId,
          toolResponses: canonicalParts
        })
      }

      const completeWithoutModel = async (text: string, details: Record<string, any>) => {
        currentPhase = 'completed'
        await markFirstVisibleOutput('tool_step', details)

        assistantText = text

        const finishedAt = new Date()
        const executionDurationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime())

        const completedDraft = await persistDraft(CHAT_TURN_STATUS.COMPLETED, true, {
          hideUntilContent: false,
          hiddenBecauseEmptyFailure: false,
          executionPhase: currentPhase,
          executionDurationMs
        })

        const completedUpdate = await chatTurnService.updateStatusIfOwned(
          turn.id,
          ownedRunId,
          CHAT_TURN_STATUS.COMPLETED,
          {
            finishedAt,
            assistantMessageId: draft.id,
            metadata: chatTurnService.mergeTurnMetadata(turn, {
              timeoutReason: null,
              slowResponse: slowResponseRecorded,
              firstOutputLatencyMs,
              executionDurationMs,
              executionPhase: currentPhase,
              finishedAt: finishedAt.toISOString(),
              skillSelection: skillSelectionMetadata,
              completedLocallyAfterApprovedTool: !!details.approvedContinuation
            })
          }
        )
        if (completedUpdate.count === 0) {
          throw createAbortError('Turn ownership changed before local completion.')
        }

        await broadcastAssistantMessage(
          {
            id: draft.id,
            content: assistantText,
            createdAt: draft.createdAt,
            metadata: {
              ...((completedDraft?.metadata as any) || {}),
              isDraft: false
            }
          },
          CHAT_TURN_STATUS.COMPLETED,
          { finishedAt, skillSelection: skillSelectionMetadata }
        )

        await chatTurnService.recordEvent(turn.id, CHAT_TURN_EVENT_TYPE.TURN_COMPLETED, {
          assistantMessageId: draft.id,
          firstOutputLatencyMs,
          executionDurationMs,
          completionMode: details.approvedContinuation
            ? 'local_after_approved_tool'
            : 'local_after_declined_approval'
        } as any)

        await prisma.llmUsage
          .update({
            where: { id: earlyUsage.id },
            data: {
              model: 'approval_continuation_local',
              success: true,
              errorType: null,
              errorMessage: null,
              durationMs: executionDurationMs,
              ttft: firstOutputLatencyMs,
              responsePreview: assistantText.substring(0, 500)
            }
          })
          .catch(() => null)

        await scheduleChatRoomSummaryIfNeeded({
          roomId: turn.roomId,
          userId: turn.userId,
          roomName: turn.room.name,
          roomMetadata
        }).catch((error) => {
          console.error('[ChatTurn] Failed to schedule chat summary after local completion:', {
            turnId: activeTurn.id,
            roomId: turn.roomId,
            error
          })
        })

        return {
          success: true,
          assistantMessageId: draft.id
        }
      }

      let historyMessages = await readHistoryMessages()

      let refusedApprovalText: string | null = null
      const approvedContinuation = findApprovedToolContinuation(historyMessages)
      if (
        approvedContinuation?.toolName &&
        typeof tools[approvedContinuation.toolName]?.execute === 'function'
      ) {
        const continuationCall = {
          type: 'tool-call',
          toolCallId: approvedContinuation.toolCallId,
          toolName: approvedContinuation.toolName,
          input: approvedContinuation.args,
          args: approvedContinuation.args,
          ...(approvedContinuation.rawToolCall?.providerMetadata
            ? { providerMetadata: approvedContinuation.rawToolCall.providerMetadata }
            : {}),
          ...(approvedContinuation.rawToolCall?.providerOptions
            ? { providerOptions: approvedContinuation.rawToolCall.providerOptions }
            : {})
        }
        historyToolCalls.set(approvedContinuation.toolCallId, continuationCall)
        currentTurnToolCalls.set(approvedContinuation.toolCallId, continuationCall)

        const { toolName, args } = approvedContinuation
        const prepared = await findPendingApproval(turn.roomId, approvedContinuation.toolCallId)
        const { targetHash, isTargetUnknown, plannedWorkoutIds } = prepared?.approval ?? {}
        const directResult = await runBesideOtherApprovals(
          turn.userId,
          prepared?.message ?? null,
          approvedContinuation.toolCallId,
          () =>
            tools[toolName].execute(args, {
              toolCallId: approvedContinuation.toolCallId,
              context: {
                turnId: activeTurn.id,
                lineageId: turn.lineageId,
                roomId: turn.roomId,
                userId: turn.userId,
                actorUserId,
                isApproved: true,
                preparedAt: prepared?.message.createdAt,
                plannedWorkoutIds,
                refuseBeforeRun: () =>
                  refuseChangedTarget(turn.userId, {
                    toolName,
                    args,
                    targetHash,
                    isTargetUnknown,
                    plannedWorkoutIds
                  }),
                refuseIfChanged: (record: unknown) =>
                  refuseChangedRecord({ toolName, args, targetHash, plannedWorkoutIds }, record)
              }
            })
        )

        const directDetailedResult = {
          toolCallId: approvedContinuation.toolCallId,
          toolName: approvedContinuation.toolName,
          args: approvedContinuation.args,
          result: directResult
        }

        allToolResults.push(directDetailedResult)
        await persistToolResultMessages(allToolResults)

        // The result takes the place of the approval, which would reach the model as the result
        const { parts, content, ...approvalMessage } = historyMessages.at(-1)
        const otherParts = (Array.isArray(parts) ? parts : content).filter(
          (part: any) => (part?.toolCallId || part?.approvalId) !== approvedContinuation.toolCallId
        )
        historyMessages = [
          ...historyMessages.slice(0, -1),
          {
            ...approvalMessage,
            role: 'tool',
            parts: [
              ...otherParts,
              {
                type: 'tool-result',
                toolCallId: approvedContinuation.toolCallId,
                toolName: approvedContinuation.toolName,
                result: directResult
              }
            ]
          }
        ]

        // The model can correct a refused change and ask for approval again, or say what is missing
        const isRefused = !!getToolResultError(directResult)
        if (isRefused) {
          refusedApprovalText = buildApprovedContinuationConfirmation(
            approvedContinuation.toolName,
            directResult,
            answerLocale
          )
        }
        // Only the model can put the warning into the athlete's words and language.
        const hasLoadWarning = Boolean((directResult as any)?.training_load_warning)
        if (
          (isMutatingChatTool(approvedContinuation.toolName) && !isRefused && !hasLoadWarning) ||
          quotaError
        ) {
          return await completeWithoutModel(
            buildApprovedContinuationConfirmation(
              approvedContinuation.toolName,
              directResult,
              answerLocale,
              approvedContinuation.args
            ),
            { approvedContinuation: true }
          )
        }
      }

      if (quotaError) {
        // Declining changes nothing, so there is nothing for the model to carry out.
        if (isDeclinedApproval(submittedMessages)) {
          return await completeWithoutModel(answerText(answerLocale, 'chat_change_declined'), {
            declinedApproval: true
          })
        }
        throw quotaError
      }

      historyMessages = addMessageDates(
        boundMessagesForModel(addDraftNotes(historyMessages)),
        timezone
      )
      Object.assign(skillSelectionMetadata, {
        boundedHistoryMessageCount: historyMessages.length,
        boundedHistoryEstimatedTokens: estimateTokenCount(historyMessages)
      })

      const coreMessages = sanitizeCoreMessagesForToolApprovals(
        await transformHistoryToCoreMessages(historyMessages)
      )
      ensureTurnNotAborted()
      const declinedCall = approvedContinuation
        ? null
        : findAnsweredToolCall(historyMessages, false)
      const normalizedMessages = ensureAnsweredToolResult(
        normalizeCoreMessagesForGemini(coreMessages),
        approvedContinuation && allToolResults[0]
          ? {
              call: historyToolCalls.get(approvedContinuation.toolCallId),
              result: allToolResults[0].result
            }
          : declinedCall && {
              call: {
                toolCallId: declinedCall.toolCallId,
                toolName: declinedCall.toolName,
                input: declinedCall.args,
                providerOptions:
                  declinedCall.rawToolCall?.providerOptions ??
                  declinedCall.rawToolCall?.providerMetadata
              },
              deniedReason: 'User denied action.'
            }
      )

      async function broadcastAssistantMessage(
        message: { id: string; content: string; createdAt: Date; metadata?: any },
        status: string,
        extra: {
          failureReason?: string | null
          finishedAt?: Date | null
          skillSelection?: Record<string, any> | null
        } = {}
      ) {
        await sendToUser(activeTurn.userId, {
          type: 'chat_message_upsert',
          roomId: activeTurn.roomId,
          message: expandStoredChatMessage({
            ...message,
            senderId: 'ai_agent',
            turn: {
              id: activeTurn.id,
              status,
              failureReason: extra.failureReason ?? null,
              startedAt,
              finishedAt: extra.finishedAt ?? null,
              metadata: extra.skillSelection ? { skillSelection: extra.skillSelection } : undefined
            }
          })
        })
      }

      async function broadcastAssistantTextDelta(
        textDelta: string,
        status: string,
        textLength = assistantText.length
      ) {
        await sendToUser(activeTurn.userId, {
          type: 'chat_assistant_text_delta',
          roomId: activeTurn.roomId,
          turnId: activeTurn.id,
          messageId: draft.id,
          textDelta,
          // Lets the client drop a piece that its copy of the message already has.
          textLength,
          runId: ownedRunId,
          status
        })
      }

      function flushPendingTextDelta(): Promise<void> {
        if (textDeltaFlushTimer !== null) {
          clearTimeout(textDeltaFlushTimer)
          textDeltaFlushTimer = null
        }
        if (!pendingTextDelta) return textDeltaFlushChain
        const delta = pendingTextDelta
        const status = pendingTextDeltaStatus
        const textLength = assistantText.length
        pendingTextDelta = ''
        textDeltaFlushChain = textDeltaFlushChain.then(() =>
          broadcastAssistantTextDelta(delta, status, textLength)
        )
        return textDeltaFlushChain
      }

      function queueAssistantTextDelta(textDelta: string, status: string): Promise<void> | void {
        pendingTextDelta += textDelta
        pendingTextDeltaStatus = status
        if (!firstDeltaSent) {
          firstDeltaSent = true
          return flushPendingTextDelta()
        }
        if (textDeltaFlushTimer === null) {
          textDeltaFlushTimer = setTimeout(() => {
            textDeltaFlushTimer = null
            void flushPendingTextDelta()
          }, TEXT_DELTA_COALESCE_MS)
        }
      }

      async function broadcastTurnStatus(reason: string, extra: Record<string, any> = {}) {
        await sendToUser(activeTurn.userId, {
          type: 'chat_turn_status',
          roomId: activeTurn.roomId,
          turnId: activeTurn.id,
          status: extra.status || CHAT_TURN_STATUS.RUNNING,
          reason,
          ...extra
        })
      }

      async function broadcastMemoryEvent(payload: {
        action: 'saved' | 'updated' | 'forgotten'
        memories: any[]
        notice: string
      }) {
        await sendToUser(activeTurn.userId, {
          type: 'chat_memory_event',
          roomId: activeTurn.roomId,
          action: payload.action,
          memories: payload.memories,
          notice: payload.notice
        })
      }

      async function logAttemptUsage(params: {
        attemptIndex: number
        usage: any
        success: boolean
        errorType?: string | null
        errorMessage?: string | null
        responsePreview: string
        durationMs: number
        repairPromptUsed: boolean
      }) {
        try {
          const promptTokens = params.usage?.inputTokens || 0
          const completionTokens = params.usage?.outputTokens || 0
          const cachedTokens = params.usage?.inputTokenDetails?.cacheReadTokens || 0
          const reasoningTokens = params.usage?.outputTokenDetails?.reasoningTokens || 0
          const estimatedCost = calculateLlmCost(
            modelName,
            promptTokens,
            completionTokens + reasoningTokens,
            cachedTokens
          )

          await prisma.llmUsage.create({
            data: {
              userId: activeTurn.userId,
              turnId: activeTurn.id,
              provider: 'gemini',
              model: modelName,
              modelType: aiSettings.aiModelPreference === 'flash' ? 'flash' : 'pro',
              operation: 'chat_attempt',
              entityType: 'ChatTurn',
              entityId: activeTurn.id,
              promptTokens,
              completionTokens,
              cachedTokens,
              reasoningTokens,
              totalTokens: promptTokens + completionTokens,
              estimatedCost,
              durationMs: params.durationMs,
              ttft: firstOutputLatencyMs,
              retryCount: params.attemptIndex,
              success: params.success,
              errorType: params.errorType || null,
              errorMessage: params.errorMessage || null,
              promptPreview: (content || '').substring(0, 500),
              responsePreview: params.responsePreview.substring(0, 500),
              promptFull: JSON.stringify({
                skillSelection: skillSelectionMetadata,
                attemptIndex: params.attemptIndex,
                repairPromptUsed: params.repairPromptUsed
              }).substring(0, 2000)
            }
          })
        } catch (error) {
          console.error('[ChatTurn] Attempt usage log failed:', error)
        }
      }

      /**
       * The row that counts against the chat allowance. It records this attempt's tokens and cost.
       * A `chat_attempt` row is only for the attempts that produced no answer, so no generation
       * counts twice.
       */
      async function logTurnUsage(params: {
        usage: any
        success: boolean
        errorType: string | null
        errorMessage: string | null
        durationMs: number
        attemptIndex: number
        repairPromptUsed: boolean
      }) {
        try {
          const promptTokens = params.usage.inputTokens || 0
          const completionTokens = params.usage.outputTokens || 0
          const cachedTokens = params.usage.inputTokenDetails?.cacheReadTokens || 0
          const reasoningTokens = params.usage?.outputTokenDetails?.reasoningTokens || 0
          const estimatedCost = calculateLlmCost(
            modelName,
            promptTokens,
            completionTokens + reasoningTokens,
            cachedTokens
          )

          await prisma.llmUsage.create({
            data: {
              userId: activeTurn.userId,
              turnId: activeTurn.id,
              provider: 'gemini',
              model: modelName,
              modelType: aiSettings.aiModelPreference === 'flash' ? 'flash' : 'pro',
              operation: 'chat',
              entityType: 'ChatMessage',
              entityId: draft.id,
              promptTokens,
              completionTokens,
              cachedTokens,
              reasoningTokens,
              totalTokens: promptTokens + completionTokens,
              estimatedCost,
              durationMs: params.durationMs,
              ttft: firstOutputLatencyMs,
              retryCount: params.attemptIndex,
              success: params.success,
              errorType: params.errorType,
              errorMessage: params.errorMessage,
              promptPreview: (content || '').substring(0, 500),
              responsePreview: assistantText.substring(0, 500),
              promptFull: JSON.stringify({
                skillSelection: skillSelectionMetadata,
                attemptIndex: params.attemptIndex,
                repairPromptUsed: params.repairPromptUsed
              }).substring(0, 2000)
            }
          })
        } catch (error) {
          console.error('[ChatTurn] LLM usage log failed:', error)
        }
      }

      async function persistDraft(
        status: string,
        force = false,
        extraMetadata: Record<string, any> = {}
      ) {
        const now = Date.now()
        if (!force && now - lastPersistAt < DRAFT_PERSIST_INTERVAL_MS) return

        const isPeriodicStreamingTextCheckpoint =
          !force &&
          status === CHAT_TURN_STATUS.STREAMING &&
          draftMetadataSynced &&
          Object.keys(extraMetadata).length === 0 &&
          currentTurnToolCalls.size === lastPersistedToolCallCount &&
          allToolResults.length === lastPersistedToolResultCount

        if (isPeriodicStreamingTextCheckpoint) {
          await flushPendingTextDelta()
          persistedText = assistantText || ' '
          lastPersistAt = now
          const lease = await chatTurnService.heartbeat(activeTurn.id, status as any, ownedRunId)
          if (lease.count === 0) {
            throw createAbortError('Turn ownership changed while persisting the response.')
          }
          const checkpoint = await chatTurnService.updateAssistantDraft({
            messageId: draft.id,
            content: persistedText
          })
          // Someone who opened the chat meanwhile has an older text, and drops the pieces after it
          // until the full message arrives.
          await broadcastAssistantMessage(checkpoint, status)
          return checkpoint
        }

        // Flush any buffered delta before saving and broadcasting the full draft so clients that
        // append deltas blindly never receive a buffered piece again after the draft upsert.
        await flushPendingTextDelta()

        const toolCallsUsed = buildPersistedToolCalls(
          Array.from(currentTurnToolCalls.values()),
          allToolResults
        )
        const toolApprovals = Array.isArray(extraMetadata.toolApprovals)
          ? extraMetadata.toolApprovals
          : []
        const hasVisibleOutput = hasVisibleAssistantArtifacts({
          assistantText,
          toolCalls: toolCallsUsed,
          toolApprovals,
          toolResults: allToolResults
        })
        const executionDurationMs = Math.max(0, Date.now() - executionStartedAtMs)
        const runtimeTimeoutReason =
          extraMetadata.timeoutReason ||
          terminalTimeoutReason ||
          (slowResponseRecorded ? CHAT_TURN_TIMEOUT_REASON.SLOW_RESPONSE : null)

        persistedText = assistantText || ' '
        lastPersistAt = now

        const isTerminalStatus = TERMINAL_PERSIST_STATUSES.has(status)
        // Terminal statuses keep the two-step order (lease check -> save draft -> status) so a
        // crash in between can never mark a turn finished with partial text.
        const lease = await chatTurnService.heartbeat(
          activeTurn.id,
          isTerminalStatus ? undefined : (status as any),
          ownedRunId
        )
        if (lease.count === 0) {
          throw createAbortError('Turn ownership changed while persisting the response.')
        }

        const updatedDraft = await chatTurnService.updateAssistantDraft({
          messageId: draft.id,
          content: persistedText,
          metadata: {
            isDraft: status !== CHAT_TURN_STATUS.COMPLETED,
            turnId: activeTurn.id,
            turnStatus: status,
            runId: ownedRunId,
            toolCalls: toolCallsUsed,
            toolsUsed: toolCallsUsed.map((entry: any) => entry.name),
            toolCallCount: toolCallsUsed.length,
            hideUntilContent: status === CHAT_TURN_STATUS.RUNNING && !hasVisibleOutput,
            hiddenBecauseEmptyFailure:
              status !== CHAT_TURN_STATUS.RUNNING &&
              !hasVisibleOutput &&
              !!extraMetadata.hiddenBecauseEmptyFailure,
            slowResponse: slowResponseRecorded,
            timeoutReason: runtimeTimeoutReason,
            firstOutputLatencyMs,
            executionDurationMs,
            executionPhase: extraMetadata.executionPhase || currentPhase,
            ...extraMetadata
          } as any
        })

        draftMetadataSynced = true
        lastPersistedToolCallCount = currentTurnToolCalls.size
        lastPersistedToolResultCount = allToolResults.length

        if (isTerminalStatus) {
          const statusHeartbeat = await chatTurnService.heartbeat(
            activeTurn.id,
            status as any,
            ownedRunId
          )
          if (statusHeartbeat.count === 0) {
            throw createAbortError('Turn ownership changed while updating response status.')
          }
        }

        await broadcastAssistantMessage(updatedDraft, status, {
          failureReason:
            typeof extraMetadata.failureReason === 'string' ? extraMetadata.failureReason : null
        })
        return updatedDraft
      }

      const markSlowResponse = async () => {
        if (slowResponseRecorded || firstVisibleOutputAt || terminalTimeoutReason) {
          return
        }

        slowResponseRecorded = true
        await chatTurnService.recordEvent(activeTurn.id, CHAT_TURN_EVENT_TYPE.SLOW_RESPONSE, {
          thresholdMs: CHAT_TURN_SLOW_RESPONSE_LIMIT_MS,
          reason: CHAT_TURN_TIMEOUT_REASON.SLOW_RESPONSE,
          phase: currentPhase
        } as any)
        await persistDraft(CHAT_TURN_STATUS.RUNNING, true, {
          slowResponse: true,
          timeoutReason: CHAT_TURN_TIMEOUT_REASON.SLOW_RESPONSE,
          executionPhase: currentPhase
        })
        await broadcastTurnStatus(CHAT_TURN_TIMEOUT_REASON.SLOW_RESPONSE, {
          phase: currentPhase,
          thresholdMs: CHAT_TURN_SLOW_RESPONSE_LIMIT_MS
        })
      }

      slowResponseTimer = setTimeout(() => {
        void markSlowResponse().catch((error) => {
          console.error('[ChatTurn] Slow response marker failed:', {
            turnId: activeTurn.id,
            error
          })
        })
      }, CHAT_TURN_SLOW_RESPONSE_LIMIT_MS)

      function ensureTurnNotAborted() {
        if (executionAbortController.signal.aborted) {
          throw createAbortError(terminalFailureReason || 'Turn aborted.')
        }
      }

      async function markFirstVisibleOutput(
        source: 'text_delta' | 'tool_step',
        extra: Record<string, any> = {}
      ) {
        if (firstVisibleOutputAt) {
          return
        }

        firstVisibleOutputAt = new Date()
        firstOutputLatencyMs = Math.max(0, firstVisibleOutputAt.getTime() - startedAt.getTime())
        currentPhase = source === 'text_delta' ? 'streaming' : 'tool_step'

        await chatTurnService.recordEvent(
          activeTurn.id,
          CHAT_TURN_EVENT_TYPE.FIRST_OUTPUT_RECEIVED,
          {
            source,
            firstOutputLatencyMs,
            ...extra
          } as any
        )
      }

      await broadcastAssistantMessage(draft, CHAT_TURN_STATUS.RUNNING)
      ensureTurnNotAborted()
      currentPhase = 'awaiting_first_output'

      const providerOptions = getHardcodedChatProviderOptions(opSettings.model, modelName)

      /** What the model gets when only the answer after the last allowed step is asked for again. */
      let lastStepMessages: ModelMessage[] | null = null
      const executeStreamAttempt = async (attemptIndex: number) => {
        let shouldRetryEmptyResponse = false
        let responseEnded = false
        let turnCompleted = false
        let providerError: unknown
        let endError: unknown
        // Text that is kept from an earlier attempt
        const textBefore = assistantText.length
        let startsNewStep = textBefore > 0
        // The AI SDK swallows errors from its callbacks, so `onEnd` keeps its own.
        const keepEndError = async (finish: () => Promise<void>) => {
          try {
            await finish()
          } catch (error) {
            endError = error
            console.error('[ChatTurn] Finishing the response failed:', {
              turnId: activeTurn.id,
              error: formatErrorForLog(error)
            })
          }
        }
        const attemptProviderOptions = providerOptions
        const repairsAnswer = attemptIndex > 0 && !lastStepMessages
        const writeRepairPromptUsed = repairsAnswer && shouldUseWriteRepairPrompt(skillSelection)
        const readRepairPromptUsed = repairsAnswer && shouldUseReadRepairPrompt(skillSelection)
        const repairPromptUsed = writeRepairPromptUsed || readRepairPromptUsed
        const attemptSystemInstruction = writeRepairPromptUsed
          ? buildWriteRepairSystemInstruction(finalSystemInstruction)
          : readRepairPromptUsed
            ? buildReadRepairSystemInstruction(finalSystemInstruction)
            : finalSystemInstruction
        const lastStep = {
          toolChoice: 'none' as const,
          instructions: buildLastStepSystemInstruction(finalSystemInstruction)
        }
        const answersOnly = lastStepMessages !== null
        let messagesOfLastStep: ModelMessage[] | null = null
        let textBeforeLastStep = 0

        if (repairPromptUsed) {
          await chatTurnService.recordEvent(turn.id, CHAT_TURN_EVENT_TYPE.SLOW_RESPONSE, {
            reason: writeRepairPromptUsed
              ? 'empty_response_repair_prompt'
              : 'empty_response_read_repair_prompt',
            attempt: attemptIndex + 1,
            phase: currentPhase
          } as any)
        }

        const result = streamText({
          model: google(modelName),
          instructions: attemptSystemInstruction,
          messages: lastStepMessages ?? normalizedMessages,
          tools,
          abortSignal: executionAbortController.signal,
          onError: ({ error }) => {
            providerError = error
            console.error('[ChatTurn] Provider error:', {
              turnId: activeTurn.id,
              error: formatErrorForLog(error)
            })
          },
          repairToolCall: async ({ toolCall, error }) => {
            if (!NoSuchToolError.isInstance(error)) {
              const input = await addMissingStartTime(turn.userId, toolCall)
              if (!input) return null
              await chatTurnService.recordEvent(turn.id, CHAT_TURN_EVENT_TYPE.TOOL_CALL_REPAIRED, {
                toolCallId: toolCall.toolCallId,
                originalToolName: toolCall.toolName,
                repairedToolName: toolCall.toolName,
                strategy: 'no-start-time'
              } as any)
              return { ...toolCall, input }
            }

            const repair = findToolNameRepair(toolCall.toolName, availableToolNames)
            if (!repair) {
              return null
            }

            await chatTurnService.recordEvent(turn.id, CHAT_TURN_EVENT_TYPE.TOOL_CALL_REPAIRED, {
              toolCallId: toolCall.toolCallId,
              originalToolName: toolCall.toolName,
              repairedToolName: repair.repairedName,
              strategy: repair.strategy,
              distance: repair.distance ?? null
            } as any)

            return {
              ...toolCall,
              toolName: repair.repairedName
            }
          },
          // One more step than the setting allows, without tools, so that a turn that used all its
          // steps on tools still ends with an answer.
          stopWhen: isStepCount(answersOnly ? 1 : opSettings.maxSteps + 1),
          prepareStep: ({ stepNumber, messages }) => {
            if (!answersOnly && stepNumber < opSettings.maxSteps) return undefined
            messagesOfLastStep = messages
            textBeforeLastStep = assistantText.length
            return lastStep
          },
          providerOptions: attemptProviderOptions,
          onChunk: async ({ chunk }) => {
            markProgress()
            if (chunk.type === 'text-delta') {
              if (!chunk.text) return
              const deltaText = startsNewStep && assistantText ? `\n\n${chunk.text}` : chunk.text
              startsNewStep = false
              await markFirstVisibleOutput('text_delta')
              assistantText += deltaText
              currentPhase = 'streaming'
              await queueAssistantTextDelta(deltaText, CHAT_TURN_STATUS.STREAMING)
              await persistDraft(CHAT_TURN_STATUS.STREAMING)
            }
          },
          onStepEnd: async ({
            content: stepContent,
            toolCalls,
            toolResults,
            usage,
            finishReason
          }) => {
            markProgress()
            await flushPendingTextDelta()
            latestUsage = usage
            startsNewStep = true
            // The SDK can go on after a step that failed. Only an error with no good step after it
            // leaves the answer unfinished.
            if (finishReason !== 'error') providerError = undefined
            if (toolCalls) {
              toolCalls.forEach((tc) => {
                historyToolCalls.set(tc.toolCallId, tc)
                currentTurnToolCalls.set(tc.toolCallId, tc)
              })
            }
            const detailed = collectStepToolResults(stepContent)
            if (detailed.length > 0) {
              allToolResults.push(...detailed)
              await persistToolResultMessages(allToolResults)
            }

            if (
              !firstVisibleOutputAt &&
              ((toolCalls?.length || 0) > 0 || (toolResults?.length || 0) > 0)
            ) {
              await markFirstVisibleOutput('tool_step', {
                toolCallCount: toolCalls?.length || 0,
                toolResultCount: toolResults?.length || 0
              })
            }

            currentPhase = toolCalls?.length ? 'tool_step' : 'streaming'

            await persistDraft(
              toolCalls?.length ? CHAT_TURN_STATUS.WAITING_FOR_TOOLS : CHAT_TURN_STATUS.STREAMING,
              true,
              {
                executionPhase: currentPhase
              }
            )
          },
          onEnd: (event) =>
            keepEndError(async () => {
              responseEnded = true
              await flushPendingTextDelta()
              // `content` and `toolCalls` cover all steps, but `text` is only the last step's. The
              // answer is everything that was streamed.
              const { usage, toolCalls: finalCalls, finishReason } = event
              latestUsage = usage
              if (!assistantText.trim()) assistantText = event.text || ''
              currentPhase = 'completed'
              // The model called a tool where none is allowed. A few words before that, such as
              // "Let me check", are no answer. A longer text is, and only the call is dropped.
              let calledToolInLastStep = ToolChoiceViolationError.isInstance(providerError)
              if (calledToolInLastStep && isWholeAnswer(assistantText.slice(textBeforeLastStep))) {
                calledToolInLastStep = false
                providerError = undefined
              }
              const hasMeaningfulText =
                !calledToolInLastStep && assistantText.slice(textBefore).trim().length > 0
              const pendingApprovals = await pinApprovalTargets(
                turn.userId,
                collectPendingApprovals(event.content)
              )
              const shouldFallbackForEmptyResponse =
                !hasMeaningfulText && pendingApprovals.length === 0

              if (
                shouldFallbackForEmptyResponse &&
                shouldRetryEmptyToolResponse(attemptIndex, allToolResults)
              ) {
                shouldRetryEmptyResponse = true
                if (calledToolInLastStep) lastStepMessages = messagesOfLastStep
                currentPhase = 'retrying_empty_response'
                await logAttemptUsage({
                  attemptIndex,
                  usage,
                  success: false,
                  errorType: calledToolInLastStep
                    ? 'TOOL_CALL_IN_LAST_STEP_RETRY'
                    : 'EMPTY_RESPONSE_RETRY',
                  errorMessage: calledToolInLastStep
                    ? 'The model called a tool after the last allowed step; asking for the answer again.'
                    : 'LLM response finished empty on initial attempt; retrying.',
                  responsePreview: '',
                  durationMs: Math.max(0, Date.now() - startedAt.getTime()),
                  repairPromptUsed
                })
                await chatTurnService
                  .recordEvent(turn.id, CHAT_TURN_EVENT_TYPE.SLOW_RESPONSE, {
                    reason: 'empty_response_retry',
                    attempt: attemptIndex + 1,
                    phase: currentPhase
                  } as any)
                  .catch((error) => {
                    console.error('[ChatTurn] Recording the retry failed:', {
                      turnId: activeTurn.id,
                      error: formatErrorForLog(error)
                    })
                  })
                return
              }

              const answerCutOff =
                providerError === undefined &&
                hasMeaningfulText &&
                pendingApprovals.length === 0 &&
                (finishReason === 'length' || finishReason === 'content-filter')
              if (answerCutOff) {
                terminalFailureReason =
                  'This answer was cut off before it was complete. Please try again or ask for a shorter answer.'
                providerError = new Error(`The answer was cut off (${finishReason}).`)
              }

              const fallbackText = shouldFallbackForEmptyResponse
                ? (hasSuccessfulMutatingToolResult(allToolResults) ? null : refusedApprovalText) ||
                  buildEmptyResponseFallbackFromToolResults(allToolResults, answerLocale)
                : null
              // The call can have been the next change, so after any change the turn ends below with
              // the note about what was saved.
              const triedToChange = allToolResults.some((toolResult) =>
                isMutatingChatTool(toolResult?.toolName || toolResult?.name || '')
              )
              if (calledToolInLastStep && fallbackText && !triedToChange) providerError = undefined

              // The SDK also ends the response when the provider fails after a tool step. The attempt
              // is thrown as failed below; text that already reached the athlete stays.
              if (providerError !== undefined) {
                const failure = {
                  attemptIndex,
                  usage,
                  errorType: answerCutOff ? 'ANSWER_CUT_OFF' : 'PROVIDER_ERROR',
                  errorMessage: 'The provider failed before the answer was complete.',
                  durationMs: Math.max(0, Date.now() - startedAt.getTime()),
                  repairPromptUsed
                }
                // An answer that ran to the length limit was generated in full, so it counts.
                if (answerCutOff && finishReason === 'length') {
                  await logTurnUsage({ ...failure, success: true })
                } else {
                  await logAttemptUsage({
                    ...failure,
                    success: false,
                    responsePreview: assistantText
                  })
                }
                return
              }

              const emptyAnswerText = answerText(answerLocale, 'chat_empty_answer')
              if (shouldFallbackForEmptyResponse) {
                assistantText = [assistantText.trim(), fallbackText || emptyAnswerText]
                  .filter(Boolean)
                  .join('\n\n')
              }

              const recoveredEmptyResponse = shouldFallbackForEmptyResponse && !!fallbackText

              if (
                !firstVisibleOutputAt &&
                hasVisibleAssistantArtifacts({
                  assistantText,
                  toolCalls: finalCalls,
                  toolResults: allToolResults
                })
              ) {
                await markFirstVisibleOutput(
                  assistantText.trim().length > 0 ? 'text_delta' : 'tool_step',
                  {
                    toolCallCount: finalCalls?.length || 0,
                    toolResultCount: allToolResults.length
                  }
                )
              }

              const finishedAt = new Date()
              const executionDurationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime())

              const completedDraft = await persistDraft(CHAT_TURN_STATUS.COMPLETED, true, {
                hideUntilContent: false,
                hiddenBecauseEmptyFailure: false,
                executionPhase: currentPhase,
                executionDurationMs,
                ...(pendingApprovals.length > 0 ? { pendingApprovals } : {})
              })

              const setCompleted = () =>
                chatTurnService.updateStatusIfOwned(
                  turn.id,
                  ownedRunId,
                  CHAT_TURN_STATUS.COMPLETED,
                  {
                    finishedAt,
                    assistantMessageId: draft.id,
                    metadata: chatTurnService.mergeTurnMetadata(turn, {
                      timeoutReason:
                        terminalTimeoutReason ||
                        (slowResponseRecorded ? CHAT_TURN_TIMEOUT_REASON.SLOW_RESPONSE : null),
                      slowResponse: slowResponseRecorded,
                      firstOutputLatencyMs,
                      executionDurationMs,
                      executionPhase: currentPhase,
                      finishedAt: finishedAt.toISOString(),
                      skillSelection: skillSelectionMetadata
                    })
                  }
                )
              // The draft is saved as completed by now, so one lost update must not fail the turn.
              const completedUpdate = await setCompleted().catch(() => setCompleted())
              if (completedUpdate.count === 0) {
                throw createAbortError('Turn ownership changed before completion.')
              }
              turnCompleted = true
              await broadcastAssistantMessage(
                {
                  id: draft.id,
                  content: assistantText || ' ',
                  createdAt: draft.createdAt,
                  metadata: {
                    ...((completedDraft?.metadata as any) || {}),
                    isDraft: false
                  }
                },
                CHAT_TURN_STATUS.COMPLETED,
                { finishedAt, skillSelection: skillSelectionMetadata }
              )

              await chatTurnService.recordEvent(turn.id, CHAT_TURN_EVENT_TYPE.TURN_COMPLETED, {
                assistantMessageId: draft.id,
                firstOutputLatencyMs,
                executionDurationMs
              } as any)
              await broadcastTurnStatus('turn_completed', {
                status: CHAT_TURN_STATUS.COMPLETED,
                assistantMessageId: draft.id,
                executionDurationMs,
                firstOutputLatencyMs
              })

              await prisma.llmUsage
                .update({
                  where: { id: earlyUsage.id },
                  data: {
                    model: modelName,
                    success: !shouldFallbackForEmptyResponse || recoveredEmptyResponse,
                    errorType: shouldFallbackForEmptyResponse
                      ? recoveredEmptyResponse
                        ? 'EMPTY_RESPONSE_RECOVERED'
                        : 'EMPTY_RESPONSE'
                      : null,
                    errorMessage: shouldFallbackForEmptyResponse
                      ? 'LLM response finished with empty text.'
                      : null,
                    durationMs: executionDurationMs,
                    ttft: firstOutputLatencyMs,
                    responsePreview: assistantText.substring(0, 500),
                    retryCount: attemptIndex
                  }
                })
                .catch(() => null)

              await logTurnUsage({
                usage,
                success: !shouldFallbackForEmptyResponse || recoveredEmptyResponse,
                errorType: shouldFallbackForEmptyResponse
                  ? recoveredEmptyResponse
                    ? 'EMPTY_RESPONSE_RECOVERED'
                    : 'EMPTY_RESPONSE'
                  : null,
                errorMessage: shouldFallbackForEmptyResponse
                  ? 'LLM response finished with empty text.'
                  : null,
                durationMs: executionDurationMs,
                attemptIndex,
                repairPromptUsed
              })

              await scheduleChatRoomSummaryIfNeeded({
                roomId: turn.roomId,
                userId: turn.userId,
                roomName: turn.room.name,
                roomMetadata
              }).catch((error) => {
                console.error('[ChatTurn] Failed to schedule chat summary after completion:', {
                  turnId: activeTurn.id,
                  roomId: turn.roomId,
                  error
                })
              })

              if (aiSettings.aiMemoryEnabled && skillSelection.extractMemories && content?.trim()) {
                const existingMemories = await userMemoryService.listMemories({
                  userId: turn.userId,
                  visibleInRoom: turn.roomId
                })
                const extraction = await extractMemoryCandidatesFromConversation({
                  userId: turn.userId,
                  roomId: turn.roomId,
                  turnId: activeTurn.id,
                  messages: [
                    { role: 'user', content, id: turn.userMessageId, createdAt: messageSentAt },
                    ...(assistantText.trim()
                      ? [{ role: 'assistant' as const, content: assistantText.trim() }]
                      : [])
                  ],
                  existingMemories: existingMemories.map((memory) => ({
                    id: memory.id,
                    scope: memory.scope,
                    content: memory.content
                  })),
                  operation: 'chat-memory-extract',
                  entityType: 'ChatTurn',
                  entityId: turn.id
                })

                const savedMemories = await userMemoryService.saveMemoryCandidates({
                  userId: turn.userId,
                  candidates: extraction.candidates
                })

                if (savedMemories.length > 0) {
                  await broadcastMemoryEvent({
                    action: 'saved',
                    memories: savedMemories,
                    notice:
                      savedMemories.length === 1
                        ? 'Saved 1 memory from this conversation.'
                        : `Saved ${savedMemories.length} memories from this conversation.`
                  }).catch((error) => {
                    console.error('[ChatTurn] Failed to broadcast auto-saved memory event:', {
                      turnId: activeTurn.id,
                      roomId: turn.roomId,
                      error
                    })
                  })
                }
              }

              const memoryToolEvent = buildMemoryEventFromToolResults(allToolResults)
              if (memoryToolEvent && memoryToolEvent.memories.length > 0) {
                await broadcastMemoryEvent(memoryToolEvent).catch((error) => {
                  console.error('[ChatTurn] Failed to broadcast tool-driven memory event:', {
                    turnId: activeTurn.id,
                    roomId: turn.roomId,
                    error
                  })
                })
              }
            })
        })

        let streamError: Error | undefined
        await result.consumeStream({
          onError: (error) => {
            streamError = error instanceof Error ? error : new Error(String(error))
            console.error('[ChatTurn] Mid-stream error from LLM:', streamError.message)
          }
        })
        if (streamError) {
          throw streamError
        }
        // An abort, or a provider that fails before it streams, ends the stream without an
        // error here. Once the whole response has arrived, `onEnd` sets the final status, so a
        // later abort must not turn it into a failure.
        if (!responseEnded) {
          ensureTurnNotAborted()
          throw providerError ?? new Error('The model returned no response.')
        }
        if (endError && !turnCompleted) {
          throw endError
        }
        if (providerError !== undefined && !turnCompleted && !shouldRetryEmptyResponse) {
          throw providerError
        }

        return shouldRetryEmptyResponse
      }

      try {
        const maxEmptyResponseAttempts = 2
        for (let attemptIndex = 0; attemptIndex < maxEmptyResponseAttempts; attemptIndex += 1) {
          const shouldRetry = await executeStreamAttempt(attemptIndex)
          if (!shouldRetry) break

          // Text that the athlete already sees stays when only the answer after it is missing.
          if (!lastStepMessages) {
            assistantText = ''
            persistedText = draft.content || ' '
            pendingTextDelta = ''
            firstDeltaSent = false
          }
          lastPersistAt = 0
          latestUsage = null
          currentPhase = 'awaiting_first_output'
        }

        return {
          success: true,
          assistantMessageId: draft.id
        }
      } catch (error: any) {
        const isExplicitTimeout =
          terminalTimeoutReason === CHAT_TURN_TIMEOUT_REASON.FIRST_OUTPUT_TIMEOUT ||
          terminalTimeoutReason === CHAT_TURN_TIMEOUT_REASON.EXECUTION_TIMEOUT
        const isInterrupted = !isExplicitTimeout && error?.name === 'AbortError'
        // Like stale turn recovery: a change that was saved is confirmed, not offered for a retry.
        const savedChange = isInterrupted
          ? null
          : await findSavedChange(turn.id, answerLocale).catch((lookupError) => {
              console.error('[ChatTurn] Looking up saved changes failed:', {
                turnId: activeTurn.id,
                error: formatErrorForLog(lookupError)
              })
              return null
            })
        const completedFromMutation = !!savedChange?.confirmation
        const terminalStatus = completedFromMutation
          ? CHAT_TURN_STATUS.COMPLETED
          : isInterrupted
            ? CHAT_TURN_STATUS.INTERRUPTED
            : CHAT_TURN_STATUS.FAILED
        const reason = completedFromMutation
          ? null
          : savedChange?.hasUncertainMutation || savedChange?.hasSavedChange
            ? UNCERTAIN_CHANGE_MESSAGE
            : terminalFailureReason ||
              (error?.name === 'AbortError' ? 'Turn aborted.' : TURN_FAILED_MESSAGE)
        if (savedChange?.confirmation) {
          assistantText = withConfirmation(assistantText, savedChange.confirmation)
        } else if (refusedApprovalText && !assistantText.trim()) {
          assistantText = refusedApprovalText
        }
        const finishedAt = new Date()
        const executionDurationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime())
        const hiddenBecauseEmptyFailure = !hasVisibleAssistantArtifacts({
          assistantText,
          toolCalls: Array.from(currentTurnToolCalls.values()),
          toolResults: allToolResults
        })

        if (completedFromMutation) {
          currentPhase = 'recovered_from_completed_mutation'
        } else if (!isExplicitTimeout) {
          currentPhase = 'failed'
        }

        await flushPendingTextDelta().catch(() => null)
        const terminalDraft = await persistDraft(terminalStatus, true, {
          interrupted: terminalStatus === CHAT_TURN_STATUS.INTERRUPTED,
          failureReason: reason,
          timeoutReason: terminalTimeoutReason,
          hiddenBecauseEmptyFailure,
          hideUntilContent: false,
          executionPhase: currentPhase,
          executionDurationMs
        }).catch(() => null)
        const terminalUpdate = await chatTurnService.updateStatusIfOwned(
          turn.id,
          ownedRunId,
          terminalStatus,
          {
            finishedAt,
            failureReason: reason,
            assistantMessageId: draft.id,
            metadata: chatTurnService.mergeTurnMetadata(turn, {
              timeoutReason:
                terminalTimeoutReason ||
                (slowResponseRecorded ? CHAT_TURN_TIMEOUT_REASON.SLOW_RESPONSE : null),
              slowResponse: slowResponseRecorded,
              firstOutputLatencyMs,
              executionDurationMs,
              executionPhase: currentPhase,
              finishedAt: finishedAt.toISOString(),
              skillSelection: skillSelectionMetadata
            })
          }
        )
        if (terminalUpdate.count === 0) {
          throw error
        }
        await broadcastAssistantMessage(
          {
            id: draft.id,
            content: assistantText || ' ',
            createdAt: draft.createdAt,
            metadata: {
              ...(((terminalDraft ?? draft).metadata as any) || {}),
              isDraft: false,
              interrupted: terminalStatus === CHAT_TURN_STATUS.INTERRUPTED,
              failureReason: reason
            }
          },
          terminalStatus,
          { failureReason: reason, finishedAt, skillSelection: skillSelectionMetadata }
        ).catch(() => null)
        await chatTurnService.recordEvent(
          turn.id,
          completedFromMutation
            ? CHAT_TURN_EVENT_TYPE.TURN_COMPLETED
            : terminalStatus === CHAT_TURN_STATUS.INTERRUPTED
              ? CHAT_TURN_EVENT_TYPE.TURN_INTERRUPTED
              : CHAT_TURN_EVENT_TYPE.TURN_FAILED,
          {
            reason:
              (completedFromMutation ? 'recovered_from_completed_mutation' : null) ||
              terminalTimeoutReason ||
              (terminalStatus === CHAT_TURN_STATUS.INTERRUPTED ? 'interrupted' : 'failed'),
            failureReason: reason,
            firstOutputLatencyMs,
            executionDurationMs,
            phase: currentPhase
          } as any
        )
        await broadcastTurnStatus(
          completedFromMutation
            ? 'turn_completed'
            : terminalStatus === CHAT_TURN_STATUS.INTERRUPTED
              ? 'turn_interrupted'
              : 'turn_failed',
          {
            status: terminalStatus,
            assistantMessageId: draft.id,
            executionDurationMs,
            firstOutputLatencyMs,
            failureReason: reason
          }
        ).catch(() => null)
        await prisma.llmUsage
          .update({
            where: { id: earlyUsage.id },
            data: {
              model: modelName,
              success: completedFromMutation,
              errorType:
                (completedFromMutation ? 'RECOVERED_COMPLETED_MUTATION' : '') ||
                (terminalTimeoutReason ? String(terminalTimeoutReason).toUpperCase() : '') ||
                (terminalStatus === CHAT_TURN_STATUS.INTERRUPTED ? 'INTERRUPTED' : 'FAILED'),
              errorMessage: terminalFailureReason || error?.message || reason,
              durationMs: executionDurationMs,
              ttft: firstOutputLatencyMs
            }
          })
          .catch(() => null)
        if (completedFromMutation) {
          console.warn('[ChatTurn] Turn stopped early after saving a change:', {
            turnId: activeTurn.id,
            error: formatErrorForLog(error)
          })
          return {
            success: true,
            assistantMessageId: draft.id
          }
        }
        throw error
      }
    } catch (error: any) {
      const activeStatuses = [
        CHAT_TURN_STATUS.RUNNING,
        CHAT_TURN_STATUS.STREAMING,
        CHAT_TURN_STATUS.WAITING_FOR_TOOLS,
        CHAT_TURN_STATUS.RECEIVED
      ]
      const reason =
        error?.statusCode === 429 && !APICallError.isInstance(error)
          ? error?.message || 'Chat quota exceeded.'
          : TURN_FAILED_MESSAGE

      const failedUpdate = await prisma.chatTurn
        .updateMany({
          where: {
            id: turn.id,
            runId: ownedRunId,
            status: { in: activeStatuses }
          },
          data: {
            status: CHAT_TURN_STATUS.FAILED,
            finishedAt: new Date(),
            failureReason: reason,
            lastHeartbeatAt: new Date()
          }
        })
        .catch(() => ({ count: 0 }))

      if (failedUpdate.count > 0) {
        await sendToUser(turn.userId, {
          type: 'chat_turn_status',
          roomId: turn.roomId,
          turnId: turn.id,
          status: CHAT_TURN_STATUS.FAILED,
          reason: 'turn_failed',
          failureReason: reason,
          quotaExceeded: error?.statusCode === 429
        }).catch(() => null)
      }

      throw error
    } finally {
      clearExecutionTimers()
    }
  })()
}

import { workoutTools } from './ai-tools/workouts'
import { planningTools } from './ai-tools/planning'
import { weekGenerationTools } from './ai-tools/week-generation'
import { libraryTools } from './ai-tools/library'
import { recommendationTools } from './ai-tools/recommendations'
import { analysisTools } from './ai-tools/analysis'
import { profileTools } from './ai-tools/profile'
import { supportTools } from './ai-tools/support'
import { mathTools } from './ai-tools/math'
import { metricTools } from './ai-tools/metric-tools'
import { nutritionTools } from './ai-tools/nutrition'
import { wellnessTools } from './ai-tools/wellness'
import { journeyTools } from './ai-tools/journey'
import { availabilityTools } from './ai-tools/availability'
import { memoryTools } from './ai-tools/memory'
import { goalTools } from './ai-tools/goals'
import { timeTools } from './ai-tools/time'
import { temporalTools } from './ai-tools/temporal'
import { summaryTools } from './ai-tools/summary'
import { integrationTools } from './ai-tools/integrations'
import type { AiSettings } from './ai-user-settings'
import type { ChatToolExecutionContext } from './chat/turns'
import { wrapChatToolsForExecution } from './chat/tool-execution'
import type { McpToolRuntimeContext } from './mcp/types'

export const TEMPORARILY_DISABLED_CHAT_TOOLS = new Set([
  'report_bug',
  'find_bug_reports',
  'ticket_search',
  'ticket_comment',
  'analyze_activity',
  'sync_data',
  'generate_report'
])

export function isChatToolTemporarilyDisabled(toolName: string) {
  return TEMPORARILY_DISABLED_CHAT_TOOLS.has(toolName)
}

export function filterChatToolsForChat<T extends Record<string, any>>(tools: T) {
  return Object.fromEntries(
    Object.entries(tools).filter(([name]) => !isChatToolTemporarilyDisabled(name))
  ) as Partial<T>
}

export const getToolsWithContext = (
  userId: string,
  timezone: string,
  settings: AiSettings,
  chatRoomId?: string,
  executionContext?: Partial<ChatToolExecutionContext>,
  mcpContext?: McpToolRuntimeContext
) => {
  const conditionalNutritionTools = settings.nutritionTrackingEnabled
    ? nutritionTools(userId, timezone, settings)
    : {}

  const tools = {
    ...workoutTools(userId, timezone, settings, mcpContext),
    ...planningTools(userId, timezone, settings, mcpContext),
    ...weekGenerationTools(userId, timezone),
    ...libraryTools(userId, settings, executionContext?.actorUserId || userId),
    ...recommendationTools(userId, timezone, mcpContext),
    ...analysisTools(userId, timezone, settings),
    ...profileTools(userId, timezone, settings, mcpContext),
    ...supportTools(userId, chatRoomId, settings),
    ...mathTools(),
    ...metricTools(userId, timezone),
    ...conditionalNutritionTools,
    ...wellnessTools(userId, timezone, settings),
    ...journeyTools(userId, timezone, settings),
    ...availabilityTools(userId, settings),
    ...memoryTools(userId, chatRoomId),
    ...goalTools(userId, timezone),
    ...timeTools(userId, timezone),
    ...temporalTools(userId, timezone, executionContext?.messageSentAt),
    ...summaryTools(userId, timezone, mcpContext),
    ...integrationTools(userId)
  }

  const filteredTools = filterChatToolsForChat(tools)

  return executionContext
    ? wrapChatToolsForExecution(filteredTools, executionContext)
    : filteredTools
}

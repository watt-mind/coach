import crypto from 'node:crypto'

export const CHAT_TURN_QUEUED_SIGNAL = 'chat_turn_queued'

export const CHAT_TURN_STATUS = {
  RECEIVED: 'RECEIVED',
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  STREAMING: 'STREAMING',
  WAITING_FOR_TOOLS: 'WAITING_FOR_TOOLS',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  INTERRUPTED: 'INTERRUPTED',
  CANCELLED: 'CANCELLED'
} as const

export type ChatTurnStatus = (typeof CHAT_TURN_STATUS)[keyof typeof CHAT_TURN_STATUS]

export const CHAT_TURN_EVENT_TYPE = {
  TURN_STARTED: 'turn_started',
  SLOW_RESPONSE: 'slow_response',
  FIRST_OUTPUT_RECEIVED: 'first_output_received',
  ASSISTANT_TEXT_DELTA: 'assistant_text_delta',
  TOOL_CALL_STARTED: 'tool_call_started',
  TOOL_CALL_COMPLETED: 'tool_call_completed',
  TOOL_CALL_FAILED: 'tool_call_failed',
  TOOL_CALL_REPAIRED: 'tool_call_repaired',
  TURN_FAILED: 'turn_failed',
  TURN_INTERRUPTED: 'turn_interrupted',
  TURN_COMPLETED: 'turn_completed'
} as const

export const CHAT_TOOL_EXECUTION_STATUS = {
  STARTED: 'STARTED',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED'
} as const

export type ChatToolExecutionStatus =
  (typeof CHAT_TOOL_EXECUTION_STATUS)[keyof typeof CHAT_TOOL_EXECUTION_STATUS]

export const ACTIVE_CHAT_TURN_STATUSES: ChatTurnStatus[] = [
  CHAT_TURN_STATUS.RECEIVED,
  CHAT_TURN_STATUS.QUEUED,
  CHAT_TURN_STATUS.RUNNING,
  CHAT_TURN_STATUS.STREAMING,
  CHAT_TURN_STATUS.WAITING_FOR_TOOLS
]

export const TERMINAL_CHAT_TURN_STATUSES: ChatTurnStatus[] = [
  CHAT_TURN_STATUS.COMPLETED,
  CHAT_TURN_STATUS.FAILED,
  CHAT_TURN_STATUS.INTERRUPTED,
  CHAT_TURN_STATUS.CANCELLED
]

export const CHAT_TURN_SLOW_RESPONSE_THRESHOLD_MS = 15 * 1000
/** Longest pause without a new piece of the answer. */
export const CHAT_TURN_EXECUTION_TIMEOUT_MS = 60 * 1000
export const CHAT_TURN_TOTAL_TIMEOUT_MS = 180 * 1000
export const CHAT_TURN_HEARTBEAT_TIMEOUT_MS = 120 * 1000

export const CHAT_TURN_TIMEOUT_REASON = {
  SLOW_RESPONSE: 'slow_response',
  FIRST_OUTPUT_TIMEOUT: 'first_output_timeout',
  EXECUTION_TIMEOUT: 'execution_timeout',
  HEARTBEAT_TIMEOUT: 'heartbeat_timeout'
} as const

export type ChatTurnTimeoutReason =
  (typeof CHAT_TURN_TIMEOUT_REASON)[keyof typeof CHAT_TURN_TIMEOUT_REASON]

export type ChatToolRefusal = { success: false; error: string }

export type ChatToolExecutionContext = {
  turnId: string
  lineageId: string
  roomId: string
  userId: string
  actorUserId?: string
  /** When the athlete sent the message that is answered, which a retry can do much later. */
  messageSentAt?: Date
  /** The athlete approved this action when it was prepared, which can be on an earlier day. */
  isApproved?: boolean
  /** When the approved action was prepared: what it says about "today" is about that day. */
  preparedAt?: Date
  /** Returns the result of a refusal when an approved action may not run any more. */
  refuseBeforeRun?: () => Promise<ChatToolRefusal | null>
  /**
   * The same check on the record that a tool has just read and is about to change: the day of the
   * food log, or the weekly plan with the meals of the day.
   */
  refuseIfChanged?: (record: unknown) => ChatToolRefusal | null
  /** The sessions of the meal window that an approved meal was prepared for. */
  plannedWorkoutIds?: string[]
}

export function isActiveChatTurnStatus(status?: string | null): status is ChatTurnStatus {
  return !!status && ACTIVE_CHAT_TURN_STATUSES.includes(status as ChatTurnStatus)
}

export function isTerminalChatTurnStatus(status?: string | null): status is ChatTurnStatus {
  return !!status && TERMINAL_CHAT_TURN_STATUSES.includes(status as ChatTurnStatus)
}

export function shouldResumeTurn(status?: string | null) {
  return status === CHAT_TURN_STATUS.INTERRUPTED
}

export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b)
    )
    return `{${entries
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

const withoutAssumedTimes = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutAssumedTimes)
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'assumed_time')
      .map(([key, entry]) => [key, withoutAssumedTimes(entry)])
  )
}

export function hashToolArgs(value: unknown) {
  return crypto
    .createHash('sha256')
    .update(stableStringify(withoutAssumedTimes(value)))
    .digest('hex')
}

export function buildToolIdempotencyKey(lineageId: string, toolName: string, argsHash: string) {
  return `${lineageId}:${toolName}:${argsHash}`
}

/** Tools that save given values over the stored ones, so that running one again adds nothing. */
export function isOverwritingChatTool(toolName: string, args: any) {
  if (toolName === 'log_hydration_intake') return args?.mode === 'SET'
  // Appends unless told otherwise
  if (toolName === 'update_workout_notes') return args?.mode === 'REPLACE'
  // Without an ID every run creates another profile
  if (toolName === 'update_sport_settings') return !!args?.id
  return (
    toolName === 'lock_meal_to_plan' ||
    toolName === 'patch_nutrition_items' ||
    toolName === 'reschedule_planned_workout' ||
    toolName === 'skip_planned_workout' ||
    toolName === 'set_planned_workout_structure' ||
    toolName.startsWith('update_')
  )
}

/** Whether two calls can change the same record: they name the same day and the same ids. */
export function haveSameTarget(
  a: { toolName: string; args: any },
  b: { toolName: string; args: any }
) {
  const shared = Object.keys(a.args || {}).filter(
    (key) => (key === 'date' || key.endsWith('_id')) && b.args?.[key] !== undefined
  )
  return (
    (shared.length > 0 || a.toolName === b.toolName) &&
    shared.every((key) => a.args[key] === b.args[key])
  )
}

export function isMutatingChatTool(toolName: string) {
  // A chart is part of the answer. Nothing is saved, so it can be drawn again.
  if (toolName === 'create_chart') return false

  return (
    toolName === 'log_nutrition_meal' ||
    toolName === 'log_hydration_intake' ||
    toolName === 'lock_meal_to_plan' ||
    toolName === 'complete_planned_meal' ||
    toolName === 'swap_planned_meal' ||
    toolName === 'swap_planned_workouts' ||
    toolName === 'skip_planned_workout' ||
    toolName === 'remember_memory' ||
    toolName === 'forget_memory' ||
    toolName === 'dismiss_recommendation' ||
    toolName === 'generate_planned_workout_structure' ||
    toolName === 'generate_training_week' ||
    toolName === 'adjust_planned_workout' ||
    toolName === 'set_planned_workout_structure' ||
    toolName === 'modify_training_plan_structure' ||
    toolName === 'save_to_workout_library' ||
    toolName === 'generate_athlete_profile' ||
    toolName === 'generate_report' ||
    toolName.startsWith('accept_') ||
    toolName.startsWith('create_') ||
    toolName.startsWith('record_') ||
    toolName.startsWith('update_') ||
    toolName.startsWith('delete_') ||
    toolName.startsWith('reschedule_') ||
    toolName.startsWith('publish_') ||
    toolName.startsWith('patch_') ||
    toolName.startsWith('sync_') ||
    toolName === 'ticket_comment' ||
    toolName === 'ticket_update' ||
    toolName === 'ticket_create' ||
    toolName === 'report_bug'
  )
}

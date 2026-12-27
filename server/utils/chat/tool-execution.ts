import { prisma } from '../db'
import {
  buildToolIdempotencyKey,
  CHAT_TOOL_EXECUTION_STATUS,
  CHAT_TURN_EVENT_TYPE,
  hashToolArgs,
  haveSameTarget,
  isMutatingChatTool,
  isOverwritingChatTool,
  type ChatToolExecutionContext
} from './turns'
import { toPrismaNullableJsonValue } from '../prisma-json'
import { formatErrorForLog } from '../errorFormatter'

type ToolLike = {
  execute?: (args: any, options: any) => Promise<any> | any
}

/** Tools report expected failures as `{ error }` or `{ success: false }` instead of throwing. */
export function getToolResultError(result: any): string | null {
  if (!result || typeof result !== 'object' || (!result.error && result.success !== false)) {
    return null
  }
  const reason = [result.error, result.message].find(
    (text) => typeof text === 'string' && text.trim()
  )
  return reason?.trim() || 'Tool execution failed'
}

const RECORD_ATTEMPTS = 3

/**
 * Records how a tool ended. The change itself is already made, so a failure here must not look like
 * a failed tool. The execution then stays STARTED, which blocks a repeat of the turn. Tells whether
 * the record was saved.
 */
async function recordOutcome(executionKey: { turnId: string; toolCallId: string }, data: any) {
  for (let attempt = 1; attempt <= RECORD_ATTEMPTS; attempt += 1) {
    try {
      await prisma.chatTurnToolExecution.update({
        where: { turnId_toolCallId: executionKey },
        data
      })
      return true
    } catch (error) {
      if (attempt < RECORD_ATTEMPTS) continue
      console.error('[ChatTool] Recording the outcome of a tool failed:', {
        ...executionKey,
        error: formatErrorForLog(error)
      })
    }
  }
  return false
}

async function recordToolEvent(turnId: string, type: string, data: Record<string, unknown>) {
  try {
    await prisma.chatTurnEvent.create({ data: { turnId, type, data: data as any } })
  } catch (error) {
    console.error('[ChatTool] Recording a tool event failed:', {
      turnId,
      type,
      error: formatErrorForLog(error)
    })
  }
}

export function wrapChatToolsForExecution(
  tools: Record<string, ToolLike>,
  fallbackContext?: Partial<ChatToolExecutionContext>
) {
  const wrapped: Record<string, ToolLike> = {}
  // The model can ask for the same change twice in one step, and the SDK runs those calls together.
  const runningChanges = new Map<string, Promise<unknown>>()
  // Changes made here that have no saved record.
  const unrecordedChanges = new Map<string, any>()
  // The changes of this run in their order. A retry of the turn starts with none.
  const madeChanges: Array<{ toolName: string; args: any; key: string }> = []

  /**
   * Whether this run saved these values and then changed the same record again, so that the same
   * call is meant to bring them back. A repeat in a retried turn is no such call.
   */
  const bringsBackValues = (toolName: string, args: any) => {
    if (!isOverwritingChatTool(toolName, args)) return false
    const key = `${toolName}:${hashToolArgs(args)}`
    const last = madeChanges.findLastIndex((change) => change.key === key)
    return (
      last >= 0 &&
      madeChanges.slice(last + 1).some((change) => haveSameTarget(change, { toolName, args }))
    )
  }

  for (const [toolName, toolDef] of Object.entries(tools)) {
    if (typeof toolDef?.execute !== 'function') {
      wrapped[toolName] = toolDef
      continue
    }

    const isMutating = isMutatingChatTool(toolName)

    const execute = async (args: any, options: any) => {
      const runtimeContext = (options?.context || {}) as Partial<ChatToolExecutionContext>
      const context = {
        ...fallbackContext,
        ...runtimeContext
      } as Partial<ChatToolExecutionContext>

      if (!context.turnId || !context.lineageId) {
        // Without a stored turn, such as on Telegram, a change is remembered by this wrapper only.
        if (!isMutating) return await toolDef.execute?.(args, options)
        const key = `${toolName}:${hashToolArgs(args)}`
        if (unrecordedChanges.has(key) && !bringsBackValues(toolName, args)) {
          return unrecordedChanges.get(key)
        }
        const result = await toolDef.execute?.(args, options)
        if (!getToolResultError(result)) {
          unrecordedChanges.set(key, result)
        }
        return result
      }

      const argsHash = hashToolArgs(args)
      const idempotencyKey = buildToolIdempotencyKey(context.lineageId, toolName, argsHash)

      const isRepeat = !isMutating || !bringsBackValues(toolName, args)
      if (isRepeat && unrecordedChanges.has(idempotencyKey)) {
        return unrecordedChanges.get(idempotencyKey)
      }

      const existingSameCall = await prisma.chatTurnToolExecution
        .findUnique({
          where: {
            turnId_toolCallId: {
              turnId: context.turnId,
              toolCallId: options.toolCallId
            }
          }
        })
        .catch(() => null)

      if (
        existingSameCall?.status === CHAT_TOOL_EXECUTION_STATUS.COMPLETED &&
        !getToolResultError(existingSameCall.result)
      ) {
        return existingSameCall.result
      }

      if (isMutating && isRepeat) {
        const completedExecutions = await prisma.chatTurnToolExecution.findMany({
          where: {
            lineageId: context.lineageId,
            toolName,
            argsHash,
            status: CHAT_TOOL_EXECUTION_STATUS.COMPLETED
          },
          orderBy: { createdAt: 'asc' }
        })
        // Rows written before failures were recorded as FAILED can still hold an error result.
        const completedExecution = completedExecutions.find(
          (execution) => !getToolResultError(execution.result)
        )

        if (completedExecution) {
          await prisma.chatTurnToolExecution.upsert({
            where: {
              turnId_toolCallId: {
                turnId: context.turnId,
                toolCallId: options.toolCallId
              }
            },
            update: {
              status: CHAT_TOOL_EXECUTION_STATUS.COMPLETED,
              result: toPrismaNullableJsonValue(completedExecution.result),
              error: null,
              metadata: {
                cachedResult: true,
                cachedFromExecutionId: completedExecution.id
              } as any
            },
            create: {
              turnId: context.turnId,
              lineageId: context.lineageId,
              toolCallId: options.toolCallId,
              toolName,
              argsHash,
              idempotencyKey,
              status: CHAT_TOOL_EXECUTION_STATUS.COMPLETED,
              result: toPrismaNullableJsonValue(completedExecution.result),
              metadata: {
                cachedResult: true,
                cachedFromExecutionId: completedExecution.id
              } as any
            }
          })

          await recordToolEvent(context.turnId, CHAT_TURN_EVENT_TYPE.TOOL_CALL_COMPLETED, {
            toolCallId: options.toolCallId,
            toolName,
            cachedResult: true
          })

          return completedExecution.result
        }
      }

      await prisma.chatTurnToolExecution.upsert({
        where: {
          turnId_toolCallId: {
            turnId: context.turnId,
            toolCallId: options.toolCallId
          }
        },
        update: {
          toolName,
          argsHash,
          idempotencyKey,
          status: CHAT_TOOL_EXECUTION_STATUS.STARTED,
          error: null,
          metadata: {
            args: toPrismaNullableJsonValue(args)
          } as any
        },
        create: {
          turnId: context.turnId,
          lineageId: context.lineageId,
          toolCallId: options.toolCallId,
          toolName,
          argsHash,
          idempotencyKey,
          status: CHAT_TOOL_EXECUTION_STATUS.STARTED,
          metadata: {
            args: toPrismaNullableJsonValue(args)
          } as any
        }
      })

      const { turnId } = context
      const call = { toolCallId: options.toolCallId, toolName }
      const recordFailure = async (error: string, result?: unknown) => {
        await recordOutcome(
          { turnId, toolCallId: options.toolCallId },
          {
            status: CHAT_TOOL_EXECUTION_STATUS.FAILED,
            error,
            ...(result === undefined ? {} : { result: toPrismaNullableJsonValue(result) })
          }
        )
        await recordToolEvent(turnId, CHAT_TURN_EVENT_TYPE.TOOL_CALL_FAILED, { ...call, error })
      }

      await recordToolEvent(turnId, CHAT_TURN_EVENT_TYPE.TOOL_CALL_STARTED, call)

      let result: any
      try {
        result = (await context.refuseBeforeRun?.()) ?? (await toolDef.execute?.(args, options))
      } catch (error: any) {
        await recordFailure(error?.message || 'Tool execution failed')
        throw error
      }

      const resultError = getToolResultError(result)
      if (resultError) {
        await recordFailure(resultError, result)
        return result
      }

      const isRecorded = await recordOutcome(
        { turnId, toolCallId: options.toolCallId },
        {
          status: CHAT_TOOL_EXECUTION_STATUS.COMPLETED,
          result: toPrismaNullableJsonValue(result),
          error: null
        }
      )
      if (isMutating && !isRecorded) unrecordedChanges.set(idempotencyKey, result)
      await recordToolEvent(turnId, CHAT_TURN_EVENT_TYPE.TOOL_CALL_COMPLETED, call)
      return result
    }

    wrapped[toolName] = {
      ...toolDef,
      execute: async (args: any, options: any) => {
        if (!isMutating) return await execute(args, options)

        const key = `${toolName}:${hashToolArgs(args)}`
        const previous = runningChanges.get(key)
        const current = previous
          ? previous.then(
              () => execute(args, options),
              () => execute(args, options)
            )
          : execute(args, options)
        runningChanges.set(key, current)
        try {
          const result = await current
          if (!getToolResultError(result)) madeChanges.push({ toolName, args, key })
          return result
        } finally {
          if (runningChanges.get(key) === current) runningChanges.delete(key)
        }
      }
    }
  }

  return wrapped
}

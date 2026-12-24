import type { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { CHAT_TOOL_EXECUTION_STATUS, isMutatingChatTool } from './turns'

export const UNCERTAIN_CHANGE_MESSAGE =
  'This response stopped while saving a change, so the change may already be saved. Check your data, then send a new message if it is missing.'

export const STOPPED_EARLY_MESSAGE =
  'The answer stopped early, so check that everything you asked for was saved.'

/**
 * Tells whether a turn that stopped early had already saved a change. `confirmation` is the text for
 * the athlete, or null when no change was saved, the last one failed, or one may still be half done.
 * Calls that wait for approval have no execution. Read-only tools are ignored, and a data sync is not
 * a change the athlete asked to keep. `hasSavedChange` says that running the turn again could repeat
 * a change, also when there is no confirmation.
 */
export function resolveSavedChange(
  executions: { status: string; toolName: string; result?: unknown }[]
) {
  const changes = executions.filter(({ toolName }) => isMutatingChatTool(toolName))
  const hasUncertainMutation = changes.some(
    ({ status }) => status === CHAT_TOOL_EXECUTION_STATUS.STARTED
  )
  const edits = changes.filter(({ toolName }) => !toolName.startsWith('sync_'))
  const hasSavedChange = edits.some(({ status }) => status === CHAT_TOOL_EXECUTION_STATUS.COMPLETED)
  const last = edits.at(-1)
  if (last?.status !== CHAT_TOOL_EXECUTION_STATUS.COMPLETED || hasUncertainMutation) {
    return { confirmation: null, hasUncertainMutation, hasSavedChange }
  }

  const message = (last.result as { message?: unknown } | null | undefined)?.message
  const saved =
    typeof message === 'string' && message.trim()
      ? message.trim()
      : `Completed ${last.toolName.replaceAll('_', ' ')}.`
  return {
    confirmation: `${saved}\n\n${STOPPED_EARLY_MESSAGE}`,
    hasUncertainMutation,
    hasSavedChange
  }
}

export async function findSavedChange(turnId: string) {
  return resolveSavedChange(
    await prisma.chatTurnToolExecution.findMany({
      where: { turnId },
      orderBy: { createdAt: 'asc' },
      select: { status: true, toolName: true, result: true }
    })
  )
}

/**
 * Refuses to run a turn again when a change that started was never recorded as finished: it may
 * already be saved, and running it again could apply it twice.
 */
export async function assertNoUncertainChatChange(
  where: Pick<Prisma.ChatTurnToolExecutionWhereInput, 'turnId' | 'lineageId'>
) {
  const unfinishedTools = await prisma.chatTurnToolExecution.findMany({
    where: { ...where, status: CHAT_TOOL_EXECUTION_STATUS.STARTED },
    select: { toolName: true }
  })
  if (unfinishedTools.some(({ toolName }) => isMutatingChatTool(toolName))) {
    throw createError({
      statusCode: 409,
      message: UNCERTAIN_CHANGE_MESSAGE
    })
  }
}

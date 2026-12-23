import type { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { CHAT_TOOL_EXECUTION_STATUS, isMutatingChatTool } from './turns'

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
      message:
        'This response stopped while saving a change, so the change may already be saved. Check your data, then send a new message if it is missing.'
    })
  }
}

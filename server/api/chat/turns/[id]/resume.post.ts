import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import {
  CHAT_TOOL_EXECUTION_STATUS,
  CHAT_TURN_STATUS,
  isMutatingChatTool
} from '../../../../utils/chat/turns'
import { chatService } from '../../../../utils/services/chatService'
import { chatTurnService } from '../../../../utils/services/chatTurnService'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['chat:write'])
  const userId = user.id
  const turnId = getRouterParam(event, 'id')

  if (!userId || !turnId) {
    throw createError({ statusCode: 400, message: 'Turn ID required.' })
  }

  const turn = await prisma.chatTurn.findUnique({
    where: { id: turnId }
  })

  if (!turn || turn.userId !== userId) {
    throw createError({ statusCode: 404, message: 'Turn not found.' })
  }

  await chatService.validateRoomAccess(userId, turn.roomId)

  if (turn.status !== CHAT_TURN_STATUS.INTERRUPTED) {
    throw createError({ statusCode: 400, message: 'Only interrupted turns can be resumed.' })
  }

  // A change that started but was never recorded as finished may already be saved. Running the turn
  // again could apply it twice.
  const unfinishedTools = await prisma.chatTurnToolExecution.findMany({
    where: { turnId: turn.id, status: CHAT_TOOL_EXECUTION_STATUS.STARTED },
    select: { toolName: true }
  })
  if (unfinishedTools.some(({ toolName }) => isMutatingChatTool(toolName))) {
    throw createError({
      statusCode: 409,
      message:
        'This response stopped while saving a change, so the change may already be saved. Check your data, then send a new message if it is missing.'
    })
  }

  const requestSnapshot = chatTurnService.getRequestSnapshot(turn)
  const rebuiltMessages = await chatTurnService.buildStableRequestMessages(
    turn.roomId,
    turn.userMessageId,
    25
  )

  await prisma.$transaction(async (tx) => {
    const resumed = await tx.chatTurn.updateMany({
      where: { id: turn.id, status: CHAT_TURN_STATUS.INTERRUPTED },
      data: {
        status: CHAT_TURN_STATUS.QUEUED,
        lastHeartbeatAt: new Date(),
        finishedAt: null,
        failureReason: null,
        metadata: {
          request: {
            ...requestSnapshot,
            messages: rebuiltMessages,
            lastMessageId: requestSnapshot.lastMessageId || turn.userMessageId
          }
        } as any
      }
    })
    if (resumed.count === 0) {
      throw createError({ statusCode: 400, message: 'Only interrupted turns can be resumed.' })
    }

    if (turn.assistantMessageId) {
      const assistantMessage = await tx.chatMessage.findUnique({
        where: { id: turn.assistantMessageId }
      })
      if (assistantMessage) {
        await tx.chatMessage.update({
          where: { id: assistantMessage.id },
          data: {
            content: ' ',
            metadata: {
              ...((assistantMessage.metadata as any) || {}),
              isDraft: true,
              turnStatus: CHAT_TURN_STATUS.QUEUED,
              interrupted: false,
              failureReason: null
            } as any
          }
        })
      }
    }
  })

  await chatTurnService.enqueueTurn(turn.id, userId)

  return {
    success: true,
    turnId: turn.id,
    status: CHAT_TURN_STATUS.QUEUED
  }
})

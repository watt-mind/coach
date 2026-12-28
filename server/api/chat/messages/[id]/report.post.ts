import { z } from 'zod'
import { cutAtCharacters } from '../../../../../shared/truncate-text'
import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import { issuesRepository } from '../../../../utils/repositories/issuesRepository'

const REASON_LABELS = {
  offensive: 'Harmful or offensive',
  unsafe_advice: 'Wrong or unsafe advice'
} as const

const reportSchema = z.object({
  reason: z.enum(['offensive', 'unsafe_advice'])
})

defineRouteMeta({
  openAPI: {
    tags: ['Chat'],
    summary: 'Report an AI coach answer',
    description: 'Files a report about an AI answer in one of the user’s own chat rooms.',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['reason'],
            properties: { reason: { type: 'string', enum: ['offensive', 'unsafe_advice'] } }
          }
        }
      }
    },
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid reason or not an AI answer' },
      401: { description: 'Unauthorized' },
      404: { description: 'Message not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['chat:write'])
  const messageId = getRouterParam(event, 'id')

  const body = reportSchema.safeParse(await readBody(event))
  if (!messageId || !body.success) {
    throw createError({ statusCode: 400, message: 'Choose a reason for the report.' })
  }

  const message = await prisma.chatMessage.findUnique({
    where: { id: messageId },
    select: { id: true, roomId: true, senderId: true, content: true, turnId: true }
  })
  if (!message) {
    throw createError({ statusCode: 404, message: 'Message not found' })
  }

  // Not chatService.validateRoomAccess: it refuses old read-only chats, which can still be reported.
  const participant = await prisma.chatParticipant.findUnique({
    where: { userId_roomId: { userId: user.id, roomId: message.roomId } },
    select: { room: { select: { deletedAt: true } } }
  })
  if (!participant || participant.room.deletedAt) {
    throw createError({ statusCode: 404, message: 'Message not found' })
  }

  if (message.senderId !== 'ai_agent') {
    throw createError({ statusCode: 400, message: 'Only answers from the coach can be reported.' })
  }

  const existing = await prisma.bugReport.findFirst({
    where: { userId: user.id, context: { path: ['messageId'], equals: message.id } },
    select: { id: true }
  })
  if (existing) return { success: true }

  const label = REASON_LABELS[body.data.reason]
  await issuesRepository.create(user.id, {
    title: `Reported coach answer: ${label}`,
    description: cutAtCharacters(message.content, 2000) || '(answer without text)',
    chatRoomId: message.roomId,
    context: {
      source: 'ai_answer_report',
      reason: body.data.reason,
      messageId: message.id,
      turnId: message.turnId
    }
  })

  return { success: true }
})

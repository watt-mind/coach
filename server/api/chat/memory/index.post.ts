import { z } from 'zod'
import type { UserMemoryCategory, UserMemoryScope } from '@prisma/client'
import { getServerSession } from '../../../utils/session'
import { chatService } from '../../../utils/services/chatService'
import { buildMemoryCandidate, userMemoryService } from '../../../utils/services/userMemoryService'

const memoryCreateSchema = z.object({
  content: z.string().trim().min(1),
  scope: z.enum(['GLOBAL', 'ROOM']).optional().default('GLOBAL'),
  roomId: z.string().min(1).nullable().optional(),
  category: z
    .enum(['PREFERENCE', 'GOAL', 'CONSTRAINT', 'PROFILE', 'COMMUNICATION', 'TEMPORARY'])
    .optional(),
  confidence: z.number().min(0).max(1).optional(),
  sensitive: z.boolean().optional(),
  pinned: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const userId = (session.user as any).id
  const rawBody = await readBody(event)
  if (!rawBody || typeof rawBody.content !== 'string' || !rawBody.content.trim()) {
    throw createError({ statusCode: 400, message: 'Content is required.' })
  }

  const parsed = memoryCreateSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Invalid memory payload.' })
  }

  const body = parsed.data
  const scope: UserMemoryScope = body.scope
  const roomId = body.roomId ?? null

  if (scope === 'ROOM') {
    if (!roomId) {
      throw createError({ statusCode: 400, message: 'Room ID is required for room memories.' })
    }
    await chatService.validateRoomAccess(userId, roomId)
  }

  const candidate = buildMemoryCandidate({
    content: body.content,
    source: 'MANUAL_UI',
    scope,
    roomId,
    category: body.category as UserMemoryCategory | undefined,
    confidence: body.confidence ?? 1,
    sensitive: body.sensitive,
    pinned: body.pinned ?? false,
    metadata: {
      createdFrom: 'ui'
    }
  })

  const result = await userMemoryService.saveMemory(userId, candidate, {
    touchConfirmedAt: true
  })

  return {
    success: true,
    created: result.created,
    updated: result.updated,
    memory: result.memory
  }
})

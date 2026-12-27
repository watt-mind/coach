import { z } from 'zod'
import type { UserMemoryCategory, UserMemoryScope, UserMemoryStatus } from '@prisma/client'
import { getServerSession } from '../../../utils/session'
import { chatService } from '../../../utils/services/chatService'
import { userMemoryService } from '../../../utils/services/userMemoryService'

const memoryPatchSchema = z.object({
  content: z.string().trim().min(1).optional(),
  scope: z.enum(['GLOBAL', 'ROOM']).optional(),
  roomId: z.string().min(1).nullable().optional(),
  category: z
    .enum(['PREFERENCE', 'GOAL', 'CONSTRAINT', 'PROFILE', 'COMMUNICATION', 'TEMPORARY'])
    .optional(),
  confidence: z.number().min(0).max(1).optional(),
  source: z.enum(['AUTO', 'USER_EXPLICIT', 'MANUAL_UI']).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED', 'DELETED']).optional(),
  pinned: z.boolean().optional(),
  sensitive: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const userId = (session.user as any).id
  const memoryId = getRouterParam(event, 'id')
  const parsed = memoryPatchSchema.safeParse(await readBody(event))

  if (!memoryId) {
    throw createError({ statusCode: 400, message: 'Memory ID is required.' })
  }

  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Invalid memory update payload.' })
  }

  const body = parsed.data
  const scope: UserMemoryScope | undefined = body.scope
  const roomId = body.roomId

  if (scope === 'ROOM' && roomId) {
    await chatService.validateRoomAccess(userId, roomId)
  }

  const memory = await userMemoryService.updateMemory(userId, memoryId, {
    ...(body.content !== undefined ? { content: body.content } : {}),
    ...(scope ? { scope } : {}),
    ...(roomId !== undefined ? { roomId } : {}),
    ...(body.category ? { category: body.category as UserMemoryCategory } : {}),
    ...(body.confidence !== undefined ? { confidence: body.confidence } : {}),
    ...(body.source ? { source: body.source } : {}),
    ...(body.status ? { status: body.status as UserMemoryStatus } : {}),
    ...(body.pinned !== undefined ? { pinned: body.pinned } : {}),
    ...(body.sensitive !== undefined ? { sensitive: body.sensitive } : {})
  })

  return {
    success: true,
    memory
  }
})

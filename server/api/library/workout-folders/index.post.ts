import { lockLibraryFolder } from '../../../utils/library-folder'
import { USER_LOCK_TRANSACTION } from '../../../utils/user-lock'
import { createOnce } from '../../../utils/create-once'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { z } from 'zod/v3'
import {
  getLibraryAccessContext,
  getWritableLibraryOwnerId,
  parseLibraryScope
} from '../../../utils/library-access'

const createFolderSchema = z.object({
  name: z.string().trim().min(1).max(80),
  parentId: z.string().nullable().optional(),
  ownerScope: z.enum(['athlete', 'coach']).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const body = await readBody(event)
  const validation = createFolderSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const context = getLibraryAccessContext(session.user)
  const { name, parentId = null, ownerScope } = validation.data
  const ownerUserId = getWritableLibraryOwnerId(context, parseLibraryScope(ownerScope, 'coach'))

  return createOnce(
    body?.creationId,
    ownerUserId,
    (id) => prisma.workoutTemplateFolder.findUnique({ where: { id } }),
    (id) =>
      prisma.$transaction(async (tx) => {
        await lockLibraryFolder(tx, 'workout', ownerUserId, parentId, 'Parent folder not found')
        const order = await tx.workoutTemplateFolder.count({
          where: { userId: ownerUserId, parentId }
        })
        return tx.workoutTemplateFolder.create({
          data: { id, userId: ownerUserId, name, parentId, order }
        })
      }, USER_LOCK_TRANSACTION)
  )
})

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

  if (parentId) {
    const parent = await prisma.trainingPlanFolder.findFirst({
      where: { id: parentId, userId: ownerUserId }
    })

    if (!parent) {
      throw createError({ statusCode: 404, message: 'Parent folder not found' })
    }
  }

  return createOnce<any>(
    body?.creationId,
    ownerUserId,
    (id) => prisma.trainingPlanFolder.findUnique({ where: { id } }),
    async (id) => {
      const siblingCount = await prisma.trainingPlanFolder.count({
        where: { userId: ownerUserId, parentId }
      })

      return prisma.trainingPlanFolder.create({
        data: {
          ...(id && { id }),
          userId: ownerUserId,
          name,
          parentId,
          order: siblingCount
        }
      })
    }
  )
})

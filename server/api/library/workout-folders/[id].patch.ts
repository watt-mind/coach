import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { z } from 'zod/v3'
import { isWorkoutTemplateFolderDescendant } from '../../../utils/workout-template-folders'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds,
  parseLibraryScope
} from '../../../utils/library-access'

const updateFolderSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  parentId: z.string().nullable().optional(),
  beforeId: z.string().nullable().optional(),
  ownerScope: z.enum(['athlete', 'coach']).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing folder ID' })
  }

  const validation = updateFolderSchema.safeParse(await readBody(event))
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const context = getLibraryAccessContext(session.user)
  const { name, parentId, beforeId, ownerScope } = validation.data
  const ownerIds = getReadableLibraryOwnerIds(
    context,
    parseLibraryScope(ownerScope, context.isCoaching ? 'all' : 'athlete')
  )

  const existing = await (prisma as any).workoutTemplateFolder.findFirst({
    where: { id, userId: { in: ownerIds } }
  })

  if (!existing) {
    throw createError({ statusCode: 404, message: 'Folder not found' })
  }

  const ownerUserId = existing.userId
  if (parentId === id) {
    throw createError({
      statusCode: 400,
      message: 'Cannot move a folder into itself or its descendant'
    })
  }

  if (parentId) {
    const parent = await (prisma as any).workoutTemplateFolder.findFirst({
      where: { id: parentId, userId: ownerUserId }
    })

    if (!parent) {
      throw createError({ statusCode: 404, message: 'Target parent folder not found' })
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const model = tx.workoutTemplateFolder
    if (parentId === undefined && beforeId === undefined)
      return model.update({ where: { id: existing.id }, data: { name } })
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${ownerUserId} FOR NO KEY UPDATE`
    const current = await model.findFirst({ where: { id, userId: ownerUserId } })
    if (!current) throw createError({ statusCode: 404, message: 'Folder not found' })
    const previousParent = current.parentId
    const nextParentId = parentId === undefined ? previousParent : parentId
    if (parentId) {
      const allFolders = await (tx as any).workoutTemplateFolder.findMany({
        where: { userId: ownerUserId },
        select: { id: true, parentId: true }
      })

      if (isWorkoutTemplateFolderDescendant(parentId, id, allFolders)) {
        throw createError({
          statusCode: 400,
          message: 'Cannot move a folder into itself or its descendant'
        })
      }
    }

    const siblings = async (parentId: string | null) =>
      (
        await model.findMany({
          where: { userId: ownerUserId, parentId },
          select: { id: true, name: true, order: true }
        })
      )
        .filter((f) => f.id !== existing.id)
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    const ordered = await siblings(nextParentId)
    const index = beforeId ? ordered.findIndex((f) => f.id === beforeId) : ordered.length
    if (index < 0)
      throw createError({ statusCode: 400, message: 'Target sibling must share the target parent' })
    ordered.splice(index, 0, current)
    const writePositions = async (list: typeof ordered) => {
      for (const [order, folder] of list.entries()) {
        const moved =
          folder.id === existing.id && (previousParent !== nextParentId || name !== undefined)
        if (folder.order === order && !moved) continue
        await model.update({
          where: { id: folder.id },
          data: {
            ...(folder.order !== order ? { order } : {}),
            ...(moved ? { parentId: nextParentId, name } : {})
          }
        })
      }
    }
    await writePositions(ordered)
    if (previousParent !== nextParentId) await writePositions(await siblings(previousParent))

    return (tx as any).workoutTemplateFolder.findFirst({
      where: { id: existing.id, userId: ownerUserId }
    })
  })

  return updated
})

import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../utils/user-lock'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds,
  parseLibraryScope
} from '../../../utils/library-access'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing folder ID' })
  }

  const context = getLibraryAccessContext(session.user)
  const scope = parseLibraryScope(getQuery(event).scope, context.isCoaching ? 'all' : 'athlete')

  const owner = await prisma.workoutTemplateFolder.findFirst({
    where: { id, userId: { in: getReadableLibraryOwnerIds(context, scope) } }
  })

  if (!owner) {
    throw createError({ statusCode: 404, message: 'Folder not found' })
  }

  const ownerUserId = owner.userId
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, ownerUserId)
    const existing = await tx.workoutTemplateFolder.findFirst({
      where: { id, userId: ownerUserId }
    })
    if (!existing) throw createError({ statusCode: 404, message: 'Folder not found' })

    await tx.workoutTemplate.updateMany({
      where: { userId: ownerUserId, folderId: id },
      data: { folderId: null }
    })

    await tx.workoutTemplateFolder.updateMany({
      where: { userId: ownerUserId, parentId: id },
      data: { parentId: existing.parentId }
    })

    await tx.workoutTemplateFolder.delete({
      where: { id: existing.id }
    })

    const siblings = await tx.workoutTemplateFolder.findMany({
      where: {
        userId: ownerUserId,
        parentId: existing.parentId
      },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }]
    })

    await Promise.all(
      siblings.map((folder: { id: string }, index: number) =>
        tx.workoutTemplateFolder.update({
          where: { id: folder.id },
          data: { order: index }
        })
      )
    )
  }, USER_LOCK_TRANSACTION)

  return { success: true }
})

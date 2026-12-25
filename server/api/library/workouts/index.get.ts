import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds,
  groupLibraryItemsByOwner,
  parseLibraryScope
} from '../../../utils/library-access'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const context = getLibraryAccessContext(session.user)
  const scope = parseLibraryScope(getQuery(event).scope, 'athlete')
  const ownerIds = getReadableLibraryOwnerIds(context, scope)

  const templates = await (prisma as any).workoutTemplate.findMany({
    where: { userId: { in: ownerIds } },
    select: {
      id: true,
      userId: true,
      folderId: true,
      title: true,
      description: true,
      type: true,
      sport: true,
      category: true,
      structuredWorkout: true,
      durationSec: true,
      tss: true,
      workIntensity: true,
      tags: true,
      usageCount: true,
      createdAt: true,
      updatedAt: true,
      folder: {
        select: {
          id: true,
          name: true,
          parentId: true
        }
      }
    },
    orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }]
  })

  if (scope === 'all') {
    return groupLibraryItemsByOwner(context, templates)
  }

  return templates.map((template: any) => ({
    ...template,
    ownerUserId: template.userId,
    ownerScope: scope === 'coach' ? 'coach' : 'athlete'
  }))
})

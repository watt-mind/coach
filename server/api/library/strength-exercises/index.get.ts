import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import {
  annotateLibraryOwner,
  getLibraryAccessContext,
  getReadableLibraryOwnerIds,
  parseLibraryScope
} from '../../../utils/library-access'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const context = getLibraryAccessContext(session.user)
  const query = getQuery(event)
  const scope = parseLibraryScope(query.scope, context.isCoaching ? 'coach' : 'athlete')
  const ownerIds = getReadableLibraryOwnerIds(context, scope)
  const q = String(query.q || '').trim()

  // The database compares array entries exactly, so aliases are matched here to ignore case.
  const wanted = q.normalize('NFC').toLowerCase()
  const aliasIds = q
    ? (
        await (prisma as any).strengthExerciseLibraryItem.findMany({
          where: { userId: { in: ownerIds } },
          select: { id: true, aliases: true }
        })
      )
        .filter((item: any) =>
          item.aliases?.some((alias: string) => alias.normalize('NFC').toLowerCase() === wanted)
        )
        .map((item: any) => item.id)
    : []

  const items = await (prisma as any).strengthExerciseLibraryItem.findMany({
    where: {
      userId: { in: ownerIds },
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: 'insensitive' } },
              { id: { in: aliasIds } },
              { notes: { contains: q, mode: 'insensitive' } },
              { movementPattern: { contains: q, mode: 'insensitive' } }
            ]
          }
        : {})
    },
    orderBy: [{ updatedAt: 'desc' }, { title: 'asc' }],
    // The library page filters in the browser, so it asks for every item.
    take: query.all === 'true' ? undefined : 50
  })

  return items.map((item: any) => annotateLibraryOwner(context, item))
})

import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import {
  getLibraryAccessContext,
  getLibraryOwnerScope,
  getReadableLibraryOwnerIds,
  groupLibraryItemsByOwner,
  parseLibraryScope
} from '../../../utils/library-access'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const userId = session.user.id
  const context = getLibraryAccessContext(session.user)
  const query = getQuery(event)
  const scope = parseLibraryScope(query.scope, 'athlete')
  const folderId = query.folderId as string | undefined
  const type = query.type as string | undefined // 'my', 'team', 'public', 'favorites'

  // 1. Determine base owner IDs for templates
  const ownerIds = getReadableLibraryOwnerIds(context, scope)

  const editableOwnerIds = getReadableLibraryOwnerIds(context, 'all')

  // 2. Fetch user's teams to include team-shared plans if needed
  const userTeams = await prisma.teamMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { teamId: true }
  })
  const teamIds = userTeams.map((t) => t.teamId)

  // 3. Build WHERE clause
  const where: any = {
    isTemplate: true
  }

  const publicPlan = {
    visibility: 'PUBLIC',
    accessState: { in: ['FREE', 'RESTRICTED'] },
    user: { deactivatedAt: null }
  }
  if (type === 'favorites') {
    // Favorite membership never grants read access: intersect the session
    // user's favorites with the currently readable templates (own scope,
    // PUBLIC, or TEAM with an ACTIVE membership) on every request.
    where.AND = [
      { favorites: { some: { userId } } },
      {
        OR: [
          { userId: { in: ownerIds } },
          publicPlan,
          { visibility: 'TEAM', teamId: { in: teamIds } }
        ]
      }
    ]
  } else if (type === 'team') {
    where.OR = [
      { teamId: { in: teamIds }, visibility: 'TEAM' },
      { userId: { in: ownerIds } } // Coaches still see their own templates
    ]
  } else if (type === 'public') {
    Object.assign(where, publicPlan)
  } else {
    // Default: filtered by ownerIds (my/coach templates)
    where.userId = { in: ownerIds }
    // A query can't carry null, so plans outside every folder have a word of their own.
    if (folderId === 'unfiled') {
      where.folderId = null
    } else if (folderId) {
      // A folder lists what its count includes: the plans of its subfolders too.
      const folders = await prisma.trainingPlanFolder.findMany({
        where: { userId: { in: ownerIds } },
        select: { id: true, parentId: true }
      })
      const folderIds = [folderId]
      for (const id of folderIds) {
        folderIds.push(
          ...folders
            // Folders moved into each other must not be followed forever
            .filter((f) => f.parentId === id && !folderIds.includes(f.id))
            .map((f) => f.id)
        )
      }
      where.folderId = { in: folderIds }
    }
  }

  const templates = await prisma.trainingPlan.findMany({
    where,
    include: {
      goal: { select: { title: true } },
      folder: { select: { name: true } },
      team: { select: { name: true } },
      _count: { select: { blocks: true } },
      // The plan cards add these up to show the length in weeks.
      blocks: { select: { durationWeeks: true, _count: { select: { weeks: true } } } },
      favorites: {
        where: { userId },
        select: { id: true }
      }
    },
    orderBy: [{ createdAt: 'desc' }]
  })

  const annotated = templates.map((template: any) => ({
    ...template,
    ...(ownerIds.includes(template.userId) || teamIds.includes(template.teamId)
      ? {}
      : {
          goalId: null,
          coachNotes: null,
          athleteNotes: null,
          customInstructions: null,
          folderId: null,
          folder: null
        }),
    isFavorite: template.favorites.length > 0,
    ownerUserId: template.userId,
    ownerScope: getLibraryOwnerScope(context, template.userId),
    isEditable: editableOwnerIds.includes(template.userId)
  }))

  if (scope === 'all' && !type && !folderId) {
    return groupLibraryItemsByOwner(context, annotated)
  }

  return annotated
})

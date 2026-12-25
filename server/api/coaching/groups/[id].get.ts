import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { prisma } from '../../../utils/db'
import { teamRepository } from '../../../utils/repositories/teamRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching', 'Groups'],
    summary: 'Get athlete group details',
    description: 'Returns the details and members of a specific athlete group.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Group not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:read'])
  rejectWhileActingAsAthlete(event.context?.session)
  const groupId = getRouterParam(event, 'id')

  if (!groupId) {
    throw createError({ statusCode: 400, message: 'Group ID is required' })
  }

  const group = await teamRepository.getGroupDetails(groupId)
  if (!group) {
    throw createError({ statusCode: 404, message: 'Group not found' })
  }

  // Permission Check
  if (group.teamId) {
    // If team-scoped, any team member with access can see it
    const hasAccess = await teamRepository.checkTeamAccess(group.teamId, user.id)
    if (!hasAccess) {
      throw createError({
        statusCode: 403,
        message: 'You do not have access to this team-scoped group'
      })
    }

    const shownIds = new Set(
      await teamRepository.filterTeamGroupAthletes(
        group.teamId,
        (group.members || []).map((member: any) => member.athleteId)
      )
    )
    group.members = (group.members || []).filter((member: any) => shownIds.has(member.athleteId))

    // Non-staff (e.g. athletes) must not see other members' emails
    const isStaff = await teamRepository.checkTeamAccess(group.teamId, user.id, [
      'OWNER',
      'ADMIN',
      'COACH'
    ])
    if (!isStaff) {
      return {
        ...group,
        members: (group.members || []).map((member: any) => {
          if (member.athlete?.id === user.id) return member
          return {
            ...member,
            athlete: {
              ...member.athlete,
              email: null
            }
          }
        })
      }
    }
  } else {
    // If private, only the owner can see it
    if (group.coachId !== user.id) {
      throw createError({ statusCode: 403, message: 'You do not own this group' })
    }

    const memberIds = (group.members || []).map((member: any) => member.athleteId)
    if (memberIds.length > 0) {
      const activeRelationships = await prisma.coachingRelationship.findMany({
        where: {
          coachId: group.coachId,
          athleteId: { in: memberIds },
          status: 'ACTIVE'
        },
        select: { athleteId: true }
      })
      const activeIds = new Set(activeRelationships.map((rel) => rel.athleteId))
      group.members = (group.members || []).filter((member: any) => activeIds.has(member.athleteId))
    }
  }

  return group
})

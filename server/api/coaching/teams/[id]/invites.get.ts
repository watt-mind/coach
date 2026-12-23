import { requireAuth } from '../../../../utils/auth-guard'
import { teamRepository } from '../../../../utils/repositories/teamRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching', 'Teams'],
    summary: 'List team invites',
    description: 'Returns the list of pending invites for a team.',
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
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Team invite codes are not available while acting as an athlete'
    })
  }
  const teamId = getRouterParam(event, 'id')

  if (!teamId) {
    throw createError({ statusCode: 400, message: 'Team ID is required' })
  }

  // Team staff can access invites; coaches only need athlete invites for roster onboarding.
  const isStaff = await teamRepository.checkTeamAccess(teamId, user.id, ['OWNER', 'ADMIN', 'COACH'])
  if (!isStaff) {
    throw createError({ statusCode: 403, message: 'Forbidden' })
  }

  const invites = await teamRepository.getTeamInvites(teamId)
  const isOwner = await teamRepository.checkTeamAccess(teamId, user.id, ['OWNER'])
  if (isOwner) return invites

  // Only the owner appoints admins, so only the owner gets the codes that do.
  const isAdmin = await teamRepository.checkTeamAccess(teamId, user.id, ['ADMIN'])

  return invites.filter((invite: any) =>
    isAdmin ? invite.role !== 'ADMIN' : invite.role === 'ATHLETE'
  )
})

import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { readNameAndDescription } from '../../../utils/coaching-names'
import { teamRepository } from '../../../utils/repositories/teamRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching', 'Groups'],
    summary: 'Rename athlete group',
    description: 'Changes the name and description of an athlete group.',
    inputSchema: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Group not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  rejectWhileActingAsAthlete(event.context.session)
  const groupId = getRouterParam(event, 'id')
  if (!groupId) {
    throw createError({ statusCode: 400, message: 'Group ID is required' })
  }

  const group = await teamRepository.getGroupDetails(groupId)
  if (!group) {
    throw createError({ statusCode: 404, message: 'Group not found' })
  }

  // The same people who may delete the group.
  if (group.teamId) {
    const hasAccess = await teamRepository.checkTeamAccess(group.teamId, user.id, [
      'OWNER',
      'ADMIN',
      'COACH'
    ])
    if (!hasAccess) {
      throw createError({
        statusCode: 403,
        message: 'Insufficient permissions for this team group'
      })
    }
  } else if (group.coachId !== user.id) {
    throw createError({ statusCode: 403, message: 'You do not own this group' })
  }

  const data = await readNameAndDescription(event)
  const updated = await teamRepository.updateGroup(groupId, data)
  return { id: updated.id, name: updated.name, description: updated.description }
})

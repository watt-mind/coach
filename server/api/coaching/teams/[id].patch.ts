import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { readNameAndDescription } from '../../../utils/coaching-names'
import { teamRepository } from '../../../utils/repositories/teamRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching', 'Teams'],
    summary: 'Rename team',
    description: 'Changes the name and description of a team. For the team owner and admins.',
    inputSchema: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Team not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  rejectWhileActingAsAthlete(event.context.session)
  const teamId = getRouterParam(event, 'id')
  if (!teamId) {
    throw createError({ statusCode: 400, message: 'Team ID is required' })
  }

  if (!(await teamRepository.checkTeamAccess(teamId, user.id, ['OWNER', 'ADMIN']))) {
    throw createError({ statusCode: 404, message: 'Team not found' })
  }

  const data = await readNameAndDescription(event)
  const team = await teamRepository.updateTeam(teamId, data)
  return { id: team.id, name: team.name, description: team.description }
})

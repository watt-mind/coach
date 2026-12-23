import { requireAuth } from '../../../utils/auth-guard'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching'],
    summary: 'List athlete invites',
    description: 'Returns the pending coach-generated athlete invites for the authenticated coach.',
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' },
      403: { description: 'Not available while acting as an athlete' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Athlete invites are not available while acting as an athlete'
    })
  }
  return await coachingRepository.getPendingAthleteInvitesForCoach(user.id)
})

import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { getRepeatableWorkouts } from '../../utils/today-ideas'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'List past workouts to repeat',
    description:
      'The different workouts of the last 90 days, the latest first, with the steps of their plan where there was one.',
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['workout:read'])
  return await getRepeatableWorkouts(await getEffectiveUserId(event))
})

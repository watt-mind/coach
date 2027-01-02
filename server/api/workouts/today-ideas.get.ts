import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { getTodayIdeas } from '../../utils/today-ideas'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get workout ideas for a day without a plan',
    description:
      'Up to three workouts the athlete could do today, chosen without AI, and what was recorded today without being planned. Empty when a workout is planned for today.',
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['workout:read'])
  return await getTodayIdeas(await getEffectiveUserId(event))
})

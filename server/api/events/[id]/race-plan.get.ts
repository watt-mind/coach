import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { buildRacePlan } from '../../../utils/race-plan'

defineRouteMeta({
  openAPI: {
    tags: ['Events'],
    summary: 'Get the race plan of an event',
    description:
      'Returns the likely finish time, pacing, power target, fueling and race week of a coming event, or null for events without one (session or Bearer with goal:read, workout:read and nutrition:read).',
    inputSchema: [
      {
        in: 'path',
        name: 'id',
        required: true,
        schema: { type: 'string' }
      }
    ]
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:read', 'workout:read', 'nutrition:read'])

  const race = await prisma.event.findFirst({
    where: { id: getRouterParam(event, 'id'), userId: user.id }
  })
  if (!race) throw createError({ statusCode: 404, message: 'Event not found' })

  return { plan: await buildRacePlan(user, race) }
})

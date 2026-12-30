import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'

defineRouteMeta({
  openAPI: {
    tags: ['Events'],
    summary: 'Remove the course of an event',
    description: 'Removes the stored race course (session or Bearer with goal:write).',
    inputSchema: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }]
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])
  // Removing it twice is fine: the course is gone either way.
  await prisma.eventCourse.deleteMany({
    where: { eventId: getRouterParam(event, 'id'), event: { userId: user.id } }
  })
  return { success: true }
})

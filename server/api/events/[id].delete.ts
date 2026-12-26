import { requireAuth } from '../../utils/auth-guard'
import { eventRepository } from '../../utils/repositories/eventRepository'
import { deleteEventForUser } from '../../utils/event-service'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing event ID' })

  const userId = user.id

  try {
    const existingEvent = await eventRepository.getById(id, userId)
    // Public events of others can be read here, but not deleted
    if (existingEvent && existingEvent.userId !== userId) {
      throw createError({ statusCode: 403, message: 'Not authorized to delete this event' })
    }

    if (!existingEvent) throw new Error('Not authorized to delete this event')

    await deleteEventForUser(userId, existingEvent)
    return { success: true }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    if (error?.message?.includes('Not authorized')) {
      throw createError({ statusCode: 403, message: error.message })
    }
    console.error('Failed to delete event:', error)
    throw createError({ statusCode: 500, message: 'Failed to delete event' })
  }
})

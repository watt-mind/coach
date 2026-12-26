import { requireAuth } from '../../utils/auth-guard'
import { eventRepository } from '../../utils/repositories/eventRepository'
import { syncEventToIntervals } from '../../utils/intervals-sync'
import { keepGoalDeadlines } from '../../utils/goal-deadlines'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing event ID' })

  const userId = user.id

  try {
    // 1. Fetch event before deletion to get externalId
    const existingEvent = await eventRepository.getById(id, userId)
    // Public events of others can be read here, but not deleted
    if (existingEvent && existingEvent.userId !== userId) {
      throw createError({ statusCode: 403, message: 'Not authorized to delete this event' })
    }

    if (existingEvent?.externalId && existingEvent.source === 'intervals') {
      // 2. Attempt sync deletion
      await syncEventToIntervals('DELETE', existingEvent, userId)
    }

    // 3. Delete locally
    await keepGoalDeadlines(userId, { id }, () => eventRepository.delete(id, userId))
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

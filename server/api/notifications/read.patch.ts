import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { AI_DATA_NOTICE_EVENT, isAthleteThemselves } from '../../utils/chat/review-notice-link'
import {
  markAllNotificationsAsRead,
  markNotificationAsRead,
  notificationEventId
} from '../../utils/notifications'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  const userId = user.id

  const body = (await readBody(event)) ?? {}
  const { id, all } = body

  const athleteOnly = isAthleteThemselves(event)
    ? undefined
    : notificationEventId(userId, AI_DATA_NOTICE_EVENT)

  if (all) {
    await markAllNotificationsAsRead(userId, athleteOnly)
    return { success: true }
  }

  if (id) {
    if (id === athleteOnly) return { success: true }
    const result = await markNotificationAsRead(userId, id)
    if (result.count === 0) {
      throw createError({
        statusCode: 404,
        message: 'Notification not found'
      })
    }
    return { success: true }
  }

  throw createError({
    statusCode: 400,
    message: 'Either id or all parameter must be provided'
  })
})

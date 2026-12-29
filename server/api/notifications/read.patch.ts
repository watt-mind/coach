import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { AI_DATA_NOTICE_EVENT } from '../../utils/chat/review-notice-link'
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

  // The chat review starts once the athlete has read this notice, so nobody else can do it for them.
  const session = event.context.session?.user
  const athleteOnly =
    session?.isCoaching || session?.isImpersonating
      ? notificationEventId(userId, AI_DATA_NOTICE_EVENT)
      : undefined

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

import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { AI_DATA_NOTICE_EVENT, isAthleteThemselves } from '../../utils/chat/review-notice-link'
import { prisma } from '../../utils/db'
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

  const noticeId = notificationEventId(userId, AI_DATA_NOTICE_EVENT)

  if (all) {
    // The lists cut its text off, so it stays unread until the athlete opens it or presses OK
    await markAllNotificationsAsRead(userId, noticeId)
    const unreadCount = await prisma.userNotification.count({ where: { userId, read: false } })
    return { success: true, unreadCount }
  }

  if (id) {
    if (id === noticeId && !isAthleteThemselves(event)) return { success: true }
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

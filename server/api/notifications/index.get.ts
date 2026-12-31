import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { announceAiDataUse, inPageLanguage } from '../../utils/chat/review-notice'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:read'])
  const userId = user.id

  const query = getQuery(event)
  const limit = Math.min(parseInt(query.limit as string) || 20, 100)
  const page = Math.max(parseInt(query.page as string) || 1, 1)
  const skip = (page - 1) * limit

  if (page === 1) await announceAiDataUse(userId, query.lang)

  const [notifications, total] = await Promise.all([
    prisma.userNotification.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      skip
    }),
    prisma.userNotification.count({ where: { userId } })
  ])

  const unreadCount = await prisma.userNotification.count({
    where: { userId, read: false }
  })

  return {
    notifications: notifications.map((row) => inPageLanguage(row, query.lang)),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    unreadCount
  }
})

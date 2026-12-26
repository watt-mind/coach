import { createError, defineEventHandler, getQuery } from 'h3'
import { prisma } from '../../../utils/db'
import { getServerSession } from '../../../utils/session'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.isAdmin) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden'
    })
  }

  const query = getQuery(event)
  const parsedPage = parseInt(query.page as string, 10)
  const parsedLimit = parseInt(query.limit as string, 10)
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : 20
  const userId = typeof query.userId === 'string' && query.userId.length > 0 ? query.userId : null

  const skip = (page - 1) * limit
  const where = userId ? { userId } : undefined

  const [deliveries, total] = await Promise.all([
    prisma.emailDelivery.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userId: true,
        templateKey: true,
        provider: true,
        providerMessageId: true,
        eventKey: true,
        audience: true,
        status: true,
        toEmail: true,
        subject: true,
        fromEmail: true,
        replyToEmail: true,
        errorCode: true,
        errorMessage: true,
        queuedAt: true,
        sentAt: true,
        deliveredAt: true,
        openedAt: true,
        clickedAt: true,
        bouncedAt: true,
        complainedAt: true,
        unsubscribedAt: true,
        createdAt: true,
        updatedAt: true,
        user: { select: { id: true, email: true, name: true } }
      }
    }),
    prisma.emailDelivery.count({ where })
  ])

  return {
    deliveries,
    total,
    page,
    totalPages: Math.ceil(total / limit)
  }
})

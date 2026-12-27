import { defineEventHandler, createError } from 'h3'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const userId = session.user.id

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      createdAt: true,
      subscriptionTier: true,
      shareRewardClaimedAt: true
    }
  })

  if (!user) {
    return { message: null }
  }

  const now = new Date()
  const minAge = Math.floor((now.getTime() - user.createdAt.getTime()) / 86400000)
  const excludedTypes =
    user.subscriptionTier !== 'FREE'
      ? ['ADVERT', 'SHARE']
      : user.shareRewardClaimedAt
        ? ['SHARE']
        : []
  const selectedMessage = await prisma.systemMessage.findFirst({
    where: {
      isActive: true,
      minUserAgeDays: { lte: minAge },
      type: { notIn: excludedTypes },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      dismissals: { none: { userId } }
    },
    orderBy: { createdAt: 'desc' }
  })
  return { message: selectedMessage }
})

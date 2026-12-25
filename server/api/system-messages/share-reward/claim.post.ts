import { z } from 'zod/v3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

const DAYS_GRANTED = 3

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  rejectWhileActingAsAthlete(session)

  const body = await readBody(event)
  const schema = z.object({
    messageId: z.string().trim().min(1).optional(),
    network: z.string().optional().nullable()
  })

  const result = schema.safeParse(body ?? {})
  if (!result.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid data' })
  }

  const now = new Date()

  const shareMessage = await prisma.systemMessage.findFirst({
    where: {
      ...(result.data.messageId ? { id: result.data.messageId } : {}),
      type: 'SHARE',
      isActive: true,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      minUserAgeDays: true
    }
  })

  if (!shareMessage) {
    throw createError({ statusCode: 404, statusMessage: 'No active share reward campaign' })
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      createdAt: true,
      subscriptionTier: true,
      trialEndsAt: true,
      shareRewardClaimedAt: true
    }
  })

  if (!user) {
    throw createError({ statusCode: 404, statusMessage: 'User not found' })
  }

  if (user.subscriptionTier !== 'FREE') {
    throw createError({ statusCode: 403, statusMessage: 'Only free users can claim this reward' })
  }

  const minAgeMs = (shareMessage.minUserAgeDays || 0) * 24 * 60 * 60 * 1000
  if (now.getTime() - user.createdAt.getTime() < minAgeMs) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Account is not eligible for this reward yet'
    })
  }

  if (user.shareRewardClaimedAt) {
    throw createError({ statusCode: 409, statusMessage: 'Share reward already claimed' })
  }

  const baseTrialDate =
    user.trialEndsAt && new Date(user.trialEndsAt) > now ? new Date(user.trialEndsAt) : now
  const nextTrialEndsAt = new Date(baseTrialDate)
  nextTrialEndsAt.setDate(nextTrialEndsAt.getDate() + DAYS_GRANTED)

  const claimed = await prisma.user.updateMany({
    where: {
      id: user.id,
      subscriptionTier: 'FREE',
      shareRewardClaimedAt: null
    },
    data: {
      trialEndsAt: nextTrialEndsAt,
      shareRewardClaimedAt: now,
      shareRewardDaysGranted: DAYS_GRANTED
    }
  })

  if (claimed.count === 0) {
    throw createError({ statusCode: 409, statusMessage: 'Share reward already claimed' })
  }

  return {
    trialEndsAt: nextTrialEndsAt.toISOString(),
    daysGranted: DAYS_GRANTED,
    alreadyClaimed: false
  }
})

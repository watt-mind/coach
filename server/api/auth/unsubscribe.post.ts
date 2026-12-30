import { verifyUnsubscribeToken } from '../../utils/unsubscribe-token'
import { prisma } from '../../utils/db'
import { wantsDailyEmail } from '../../utils/daily-recommendation-email'
import { z } from 'zod/v3'

const unsubscribeSchema = z.object({
  token: z.string(),
  all: z.boolean().default(true) // Currently we only support global unsubscribe via token
})

export default defineEventHandler(async (event) => {
  // The unsubscribe button of a mail app posts to the address in the header, with a body of its own
  const body = await readBody(event)
  const result = unsubscribeSchema.safeParse({ token: getQuery(event).token, ...body })

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid request'
    })
  }

  const { token } = result.data
  const userId = verifyUnsubscribeToken(token)

  if (!userId) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Invalid or expired unsubscribe token'
    })
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true }
  })

  if (user) {
    const existing = await prisma.emailPreference.findUnique({
      where: { userId_channel: { userId, channel: 'EMAIL' } },
      select: { dailyCoach: true, createdAt: true, consentUpdatedAt: true }
    })
    // The new consent date would make the old default look like a choice, see wantsDailyEmail.
    const unchosenDailyCoach = existing?.dailyCoach === true && !wantsDailyEmail(existing)

    // Update preferences to global unsubscribe
    await prisma.emailPreference.upsert({
      where: {
        userId_channel: {
          userId,
          channel: 'EMAIL'
        }
      },
      update: {
        ...(unchosenDailyCoach ? { dailyCoach: false } : {}),
        globalUnsubscribe: true,
        consentUpdatedAt: new Date()
      },
      create: {
        userId,
        channel: 'EMAIL',
        globalUnsubscribe: true,
        consentUpdatedAt: new Date()
      }
    })

    // Also add to suppression list for good measure (MANUAL reason)
    await prisma.emailSuppression.upsert({
      where: {
        email_reason_active: {
          email: user.email,
          reason: 'MANUAL',
          active: true
        }
      },
      update: { updatedAt: new Date() },
      create: {
        email: user.email,
        reason: 'MANUAL',
        source: 'unsubscribe_page'
      }
    })
  }

  return {
    success: true,
    message: 'You have been successfully unsubscribed from all optional emails.'
  }
})

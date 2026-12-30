import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { wantsDailyEmail } from '../../utils/daily-recommendation-email'
import { z } from 'zod/v3'

const dayEnum = z.enum([
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY'
])

const updateSchema = z.object({
  onboarding: z.boolean().optional(),
  workoutAnalysis: z.boolean().optional(),
  thresholdUpdates: z.boolean().optional(),
  planUpdates: z.boolean().optional(),
  billing: z.boolean().optional(),
  productUpdates: z.boolean().optional(),
  retentionNudges: z.boolean().optional(),
  dailyCoach: z.boolean().optional(),
  dailyCoachTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
    .optional(),
  dailyCoachDays: z.array(dayEnum).optional(),
  marketing: z.boolean().optional(),
  globalUnsubscribe: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  // Admin impersonation and coach "act as" put another person's id on the session.
  if (session.user.isImpersonating || session.user.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Only the account owner can change email preferences'
    })
  }

  const body = await readValidatedBody(event, (b) => updateSchema.parse(b))

  const userId = session.user.id
  const where = { userId_channel: { userId, channel: 'EMAIL' as const } }

  return prisma.$transaction(async (tx) => {
    const now = new Date()
    const existing = await tx.emailPreference.findUnique({
      where,
      select: { createdAt: true, consentUpdatedAt: true, dailyCoach: true }
    })
    const existingCreatedAt =
      existing?.createdAt instanceof Date ? existing.createdAt.getTime() : null
    const consentUpdatedAt =
      existingCreatedAt !== null ? new Date(Math.max(now.getTime(), existingCreatedAt + 2000)) : now
    const preserveUnchosenDailyCoach =
      body.dailyCoach === undefined &&
      existing?.dailyCoach === true &&
      existing.createdAt instanceof Date &&
      existing.consentUpdatedAt instanceof Date &&
      !wantsDailyEmail(existing)

    const preferences = await tx.emailPreference.upsert({
      where,
      update: {
        ...body,
        ...(preserveUnchosenDailyCoach ? { dailyCoach: false } : {}),
        consentUpdatedAt
      },
      create: {
        userId,
        ...body,
        createdAt: new Date(now.getTime() - 2000),
        consentUpdatedAt: now
      }
    })

    // The settings page sends globalUnsubscribe only when the person changes it, so false
    // is consent to resubscribe.
    if (body.globalUnsubscribe === false) {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } })

      if (user) {
        // Deleted rather than set inactive: (email, reason, active) is unique, so a second
        // cycle would collide with the first inactive row.
        await tx.emailSuppression.deleteMany({
          where: {
            email: user.email,
            reason: 'MANUAL',
            source: 'unsubscribe_page',
            active: true
          }
        })
      }
    }

    // A repeated "off" confirms an unclear unsubscribe, see email-notice.get.ts
    if (body.globalUnsubscribe === true) {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } })

      if (user) {
        await tx.emailSuppression.updateMany({
          where: {
            email: user.email,
            reason: 'MANUAL',
            source: 'unsubscribe_page',
            active: true
          },
          data: { updatedAt: now }
        })
      }
    }

    return preferences
  })
})

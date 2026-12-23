import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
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

  const body = await readValidatedBody(event, (b) => updateSchema.parse(b))

  const userId = session.user.id
  // Admin impersonation and coach "act as" put another person's id on the session.
  const isOwnAccount = !session.user.isImpersonating && !session.user.isCoaching
  const where = { userId_channel: { userId, channel: 'EMAIL' as const } }

  return prisma.$transaction(async (tx) => {
    // The settings page sends globalUnsubscribe with every save, so only a change from
    // true to false counts as consent to resubscribe.
    const previous = await tx.emailPreference.findUnique({
      where,
      select: { globalUnsubscribe: true }
    })
    const isResubscribing =
      isOwnAccount && previous?.globalUnsubscribe === true && body.globalUnsubscribe === false

    const preferences = await tx.emailPreference.upsert({
      where,
      update: {
        ...body,
        consentUpdatedAt: new Date()
      },
      create: {
        userId,
        ...body,
        consentUpdatedAt: new Date()
      }
    })

    if (isResubscribing) {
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

    return preferences
  })
})

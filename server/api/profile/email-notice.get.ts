import { UNCLEAR_UNSUBSCRIBE_UNTIL } from '../../../shared/email-notice'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { wantsDailyEmail } from '../../utils/daily-recommendation-email'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Whether to ask about switched-off emails',
    description:
      'True for people whom an unclear link in older emails unsubscribed and who have not answered yet.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { show: { type: 'boolean' }, dailyChosen: { type: 'boolean' } }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

const hidden = { show: false, dailyChosen: false }

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.id) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  // Only the account owner can answer, see email-preferences.put.ts
  if (session.user.isImpersonating || session.user.isCoaching) return hidden

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { email: true }
  })
  if (!user) return hidden

  const suppressions = await prisma.emailSuppression.findMany({
    where: { email: user.email, active: true },
    select: { reason: true, source: true, updatedAt: true }
  })

  // With another suppression, such as a bounce, switching emails on would change nothing.
  const [only, ...others] = suppressions
  const show =
    others.length === 0 &&
    only?.reason === 'MANUAL' &&
    only.source === 'unsubscribe_page' &&
    only.updatedAt < UNCLEAR_UNSUBSCRIBE_UNTIL
  if (!show) return hidden

  // Unsubscribing moved the consent date, so the old default of the daily email looks like a
  // choice. Only settings saved after it tell that the person wants that email.
  const preference = await prisma.emailPreference.findUnique({
    where: { userId_channel: { userId: session.user.id, channel: 'EMAIL' } },
    select: { dailyCoach: true, createdAt: true, consentUpdatedAt: true }
  })
  const savedLater =
    !!preference && preference.consentUpdatedAt.getTime() - only.updatedAt.getTime() > 5000

  return { show, dailyChosen: savedLater && wantsDailyEmail(preference) }
})

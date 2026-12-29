import { UNCLEAR_UNSUBSCRIBE_UNTIL } from '../../../shared/email-notice'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'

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
            schema: { type: 'object', properties: { show: { type: 'boolean' } } }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.id) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  // Only the account owner can answer, see email-preferences.put.ts
  if (session.user.isImpersonating || session.user.isCoaching) return { show: false }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { email: true }
  })
  if (!user) return { show: false }

  const suppressions = await prisma.emailSuppression.findMany({
    where: { email: user.email, active: true },
    select: { reason: true, source: true, updatedAt: true }
  })

  // With another suppression, such as a bounce, switching emails on would change nothing.
  const [only, ...others] = suppressions
  return {
    show:
      others.length === 0 &&
      only?.reason === 'MANUAL' &&
      only.source === 'unsubscribe_page' &&
      only.updatedAt < UNCLEAR_UNSUBSCRIBE_UNTIL
  }
})

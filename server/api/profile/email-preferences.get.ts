import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  let preferences = await prisma.emailPreference.findFirst({
    where: { userId: session.user.id }
  })

  if (!preferences) {
    preferences = await prisma.emailPreference.create({
      data: {
        userId: session.user.id
      }
    })
  }

  // An unsubscribe-link suppression still blocks sending when the preference says otherwise.
  // Report it, so the person can see it and opt back in.
  if (!preferences.globalUnsubscribe) {
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { email: true }
    })
    const suppression =
      user &&
      (await prisma.emailSuppression.findFirst({
        where: {
          email: user.email,
          reason: 'MANUAL',
          source: 'unsubscribe_page',
          active: true
        }
      }))
    if (suppression) return { ...preferences, globalUnsubscribe: true }
  }

  return preferences
})

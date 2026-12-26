import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  rejectWhileActingAsAthlete(session)

  // Find the user
  const user = await prisma.user.findUnique({
    where: { email: session.user.email }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  // Delete the integration
  await prisma.integration.deleteMany({
    where: {
      userId: user.id,
      provider: 'intervals'
    }
  })

  // Also remove the sign-in link, unless it is the only way this user can sign in:
  // a new Intervals.icu sign-in no longer links to an existing user by email alone.
  const otherSignInMethods = await prisma.account.count({
    where: { userId: user.id, provider: { not: 'intervals' } }
  })
  if (otherSignInMethods > 0) {
    await prisma.account.deleteMany({
      where: {
        userId: user.id,
        provider: 'intervals'
      }
    })
  } else {
    await prisma.account.updateMany({
      where: {
        userId: user.id,
        provider: 'intervals'
      },
      data: {
        access_token: null,
        refresh_token: null,
        expires_at: null,
        scope: null
      }
    })
  }

  return {
    success: true
  }
})

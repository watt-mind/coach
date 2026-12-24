import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { revokeStravaAuthorization } from '../../../utils/strava'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Disconnect Strava',
    description: 'Disconnects the Strava integration for the authenticated user.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                message: { type: 'string' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Integration not found' },
      502: { description: 'Strava could not confirm the disconnect; try again' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  rejectWhileActingAsAthlete(session)

  try {
    const user = await prisma.user.findUnique({
      where: { email: session.user.email }
    })

    if (!user) {
      throw createError({
        statusCode: 404,
        message: 'User not found'
      })
    }

    const integration = await prisma.integration.findFirst({
      where: {
        userId: user.id,
        provider: 'strava'
      }
    })

    if (!integration) {
      throw createError({
        statusCode: 404,
        message: 'Strava integration not found'
      })
    }

    // Nothing else depends on this authorization: a Strava account connects to one user only,
    // and signing in with Strava asks for a new authorization instead of using stored tokens.
    if (!(await revokeStravaAuthorization(integration))) {
      // Keep the tokens: without them the authorization could not be revoked later.
      throw createError({
        statusCode: 502,
        message: 'Strava could not confirm the disconnect. Please try again in a few minutes.'
      })
    }

    await prisma.integration.delete({
      where: { id: integration.id }
    })

    return {
      success: true,
      message: 'Strava disconnected successfully'
    }
  } catch (error: any) {
    if (error?.statusCode === 502) throw error
    console.error('Failed to disconnect Strava:', error)
    throw createError({
      statusCode: 500,
      message: error.message || 'Failed to disconnect Strava'
    })
  }
})

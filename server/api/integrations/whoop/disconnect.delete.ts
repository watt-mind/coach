import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Disconnect Whoop',
    description: 'Disconnects the Whoop integration for the authenticated user.',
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
      404: { description: 'Integration not found' }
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

    // Find and delete the integration
    const integration = await prisma.integration.findFirst({
      where: {
        userId: user.id,
        provider: 'whoop'
      }
    })

    if (!integration) {
      throw createError({
        statusCode: 404,
        message: 'Whoop integration not found'
      })
    }

    await prisma.integration.delete({
      where: { id: integration.id }
    })

    return {
      success: true,
      message: 'Whoop disconnected successfully'
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Failed to disconnect Whoop:', error)
    throw createError({
      statusCode: 500,
      message: error.message || 'Failed to disconnect Whoop'
    })
  }
})

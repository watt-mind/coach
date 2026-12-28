import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Disconnect Yazio',
    description: 'Disconnects the Yazio integration for the authenticated user.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' }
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
    const user = await prisma.user.findUnique({
      where: { email: session.user.email }
    })

    if (!user) {
      throw createError({
        statusCode: 404,
        message: 'User not found'
      })
    }

    const { count } = await prisma.integration.deleteMany({
      where: { userId: user.id, provider: 'yazio' }
    })

    if (count === 0) {
      throw createError({
        statusCode: 404,
        message: 'Yazio integration not found'
      })
    }

    return { success: true }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Failed to disconnect Yazio:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to disconnect Yazio'
    })
  }
})

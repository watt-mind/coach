import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

const DEFAULT_SHARE_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Share workout',
    description: 'Generates or revokes a public share token for a workout.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['action'],
            properties: {
              action: { type: 'string', enum: ['generate', 'revoke'] }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                token: { type: 'string', nullable: true },
                success: { type: 'boolean', nullable: true }
              }
            }
          }
        }
      },
      400: { description: 'Invalid action' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }
  rejectWhileActingAsAthlete(session)

  const workoutId = getRouterParam(event, 'id')
  const { action } = await readBody(event)

  if (!workoutId) {
    throw createError({ statusCode: 400, message: 'Workout ID required' })
  }

  const userId = (session.user as any).id

  // Verify ownership
  const workout = await prisma.workout.findFirst({
    where: { id: workoutId, userId }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  if (action === 'generate') {
    const now = new Date()
    let shareToken = await prisma.shareToken.findFirst({
      where: {
        userId,
        resourceType: 'WORKOUT',
        resourceId: workoutId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
      },
      orderBy: { createdAt: 'desc' }
    })

    if (!shareToken) {
      shareToken = await prisma.shareToken.create({
        data: {
          userId,
          resourceType: 'WORKOUT',
          resourceId: workoutId,
          accessMode: 'PREVIEW',
          expiresAt: new Date(now.getTime() + DEFAULT_SHARE_EXPIRY_MS)
        }
      })
    }

    return { token: shareToken.token }
  }

  if (action === 'revoke') {
    await prisma.shareToken.deleteMany({
      where: {
        userId,
        resourceType: 'WORKOUT',
        resourceId: workoutId
      }
    })
    await prisma.workout.update({
      where: { id: workoutId },
      data: { shareToken: null }
    })
    return { success: true }
  }

  throw createError({ statusCode: 400, message: 'Invalid action' })
})

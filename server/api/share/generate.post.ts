import { requireAuth } from '../../utils/auth-guard'
import { getActingCoachId } from '../../utils/library-access'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { plannedWorkoutRepository } from '../../utils/repositories/plannedWorkoutRepository'

// Sharing a resource needs the scope that its read endpoint requires.
const SHARE_SCOPES = new Map([
  ['WORKOUT', 'workout:read'],
  ['PLANNED_WORKOUT', 'workout:read'],
  ['NUTRITION', 'nutrition:read'],
  ['WELLNESS', 'health:read'],
  ['CHAT_ROOM', 'chat:read'],
  ['REPORT', 'profile:read'],
  ['TRAINING_PLAN', 'plan:read']
])

defineRouteMeta({
  openAPI: {
    tags: ['Share'],
    summary: 'Generate share token',
    description: 'Generates a share token for a specific resource.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['resourceType', 'resourceId'],
            properties: {
              resourceType: {
                type: 'string',
                enum: [
                  'WORKOUT',
                  'REPORT',
                  'NUTRITION',
                  'PLANNED_WORKOUT',
                  'TRAINING_PLAN',
                  'WELLNESS',
                  'CHAT_ROOM'
                ]
              },
              resourceId: { type: 'string' },
              expiresIn: {
                type: ['number', 'null'],
                description: 'Expiration in seconds. Null creates a non-expiring link.'
              },
              forceNew: {
                type: 'boolean',
                description:
                  'Apply expiresIn to every active link of this resource and return the latest one. A new link is created only when none is active.'
              }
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
                token: { type: 'string' },
                url: { type: 'string' }
              }
            }
          }
        }
      },
      400: { description: 'Missing or unknown resource type' },
      401: { description: 'Unauthorized' },
      403: { description: 'Insufficient scope' },
      404: { description: 'Resource not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { resourceType, resourceId, expiresIn, forceNew } = await readBody(event)

  if (!resourceType || !resourceId) {
    throw createError({ statusCode: 400, message: 'Missing resourceType or resourceId' })
  }

  const requiredScope = SHARE_SCOPES.get(resourceType)
  if (!requiredScope) {
    throw createError({ statusCode: 400, message: 'Unknown resourceType' })
  }

  const user = await requireAuth(event, [requiredScope])
  let userId = user.id

  // Verify resource existence and ownership
  let resourceExists = false
  if (resourceType === 'REPORT') {
    const report = await prisma.report.findFirst({
      where: { id: resourceId, userId }
    })
    resourceExists = !!report
  } else if (resourceType === 'WORKOUT') {
    const workout = await workoutRepository.getById(resourceId, userId)
    resourceExists = !!workout
  } else if (resourceType === 'NUTRITION') {
    const nutrition = await nutritionRepository.getById(resourceId, userId)
    resourceExists = !!nutrition
  } else if (resourceType === 'PLANNED_WORKOUT') {
    const planned = await plannedWorkoutRepository.getById(resourceId, userId)
    resourceExists = !!planned
  } else if (resourceType === 'TRAINING_PLAN') {
    const plan = await prisma.trainingPlan.findFirst({
      where: { id: resourceId, userId }
    })
    resourceExists = !!plan
    // Acting as an athlete, a coach shares their own templates. The link belongs to the plan's owner.
    const coachId = plan ? null : getActingCoachId(event.context?.session?.user)
    if (coachId) {
      const template = await prisma.trainingPlan.findFirst({
        where: { id: resourceId, userId: coachId, isTemplate: true }
      })
      resourceExists = !!template
      if (template) userId = coachId
    }
  } else if (resourceType === 'WELLNESS') {
    const wellness = await prisma.wellness.findFirst({
      where: { id: resourceId, userId }
    })
    resourceExists = !!wellness
  } else if (resourceType === 'CHAT_ROOM') {
    const room = await prisma.chatRoom.findFirst({
      where: {
        id: resourceId,
        users: { some: { userId } },
        deletedAt: null
      }
    })
    resourceExists = !!room
  }

  if (!resourceExists) {
    throw createError({ statusCode: 404, message: 'Resource not found or access denied' })
  }

  const defaultExpirySeconds = 30 * 24 * 60 * 60
  const normalizedExpiresIn =
    expiresIn === null
      ? null
      : typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
        ? Math.floor(expiresIn)
        : defaultExpirySeconds
  const now = new Date()

  const expiresAt =
    normalizedExpiresIn === null ? null : new Date(now.getTime() + normalizedExpiresIn * 1000)
  const accessMode = resourceType === 'TRAINING_PLAN' ? 'FULL' : 'PREVIEW'
  const active = {
    userId,
    resourceType,
    resourceId,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
  }

  let shareToken
  if (forceNew) {
    // The expiry is a setting of the resource's link: links already sent keep their
    // address and follow the new expiry.
    const where = { ...active, accessMode }
    shareToken = await prisma.$transaction(async (tx) => {
      await tx.shareToken.updateMany({ where, data: { expiresAt } })
      return tx.shareToken.findFirst({ where, orderBy: { createdAt: 'desc' } })
    })
  } else {
    // Reuse existing active token for this resource.
    shareToken = await prisma.shareToken.findFirst({
      where: { ...active, ...(resourceType === 'TRAINING_PLAN' ? { accessMode } : {}) },
      orderBy: { createdAt: 'desc' }
    })
  }

  if (!shareToken) {
    shareToken = await prisma.shareToken.create({
      data: { userId, resourceType, resourceId, accessMode, expiresAt }
    })
  }

  const config = useRuntimeConfig()
  const siteUrl = (config.public.siteUrl || 'http://localhost:3000').replace(/\/+$/, '')
  let sharePath: string

  switch (resourceType) {
    case 'REPORT':
      sharePath = '/share/profile'
      break
    case 'WORKOUT':
      sharePath = '/share/workouts'
      break
    case 'NUTRITION':
      sharePath = '/share/nutrition'
      break
    case 'PLANNED_WORKOUT':
      sharePath = '/share/planned-workout'
      break
    case 'TRAINING_PLAN':
      sharePath = '/training-plans/access'
      break
    case 'WELLNESS':
      sharePath = '/share/wellness'
      break
    case 'CHAT_ROOM':
      sharePath = '/share/chat'
      break
    default:
      sharePath = `/share/${resourceType.toLowerCase()}`
  }

  return {
    token: shareToken.token,
    url: `${siteUrl}${sharePath}/${shareToken.token}`
  }
})

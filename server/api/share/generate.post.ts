import { requireAuth } from '../../utils/auth-guard'
import { rejectCredentialsForOthers } from '../../utils/acting-as-athlete'
import { getActingCoachId } from '../../utils/library-access'
import { SHARE_TYPES, isShareType, shareLinkUrl } from '../../utils/share-links'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { plannedWorkoutRepository } from '../../utils/repositories/plannedWorkoutRepository'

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
  const { resourceType, resourceId, expiresIn, forceNew } = (await readBody(event)) ?? {}

  if (!resourceType || !resourceId) {
    throw createError({ statusCode: 400, message: 'Missing resourceType or resourceId' })
  }

  if (!isShareType(resourceType)) {
    throw createError({ statusCode: 400, message: 'Unknown resourceType' })
  }

  const user = await requireAuth(event, [...SHARE_TYPES[resourceType].scopes])
  let userId = user.id

  // Acting as an athlete, a coach shares their own templates, and nothing of the athlete's. The
  // link belongs to the plan's owner.
  const session = event.context?.session
  const coachId = resourceType === 'TRAINING_PLAN' ? getActingCoachId(session?.user) : null
  const template = coachId
    ? await prisma.trainingPlan.findFirst({
        where: { id: resourceId, userId: coachId, isTemplate: true }
      })
    : null
  if (coachId && template) userId = coachId
  else rejectCredentialsForOthers(session)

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
    const plan =
      template ??
      (await prisma.trainingPlan.findFirst({
        where: { id: resourceId, userId }
      }))
    resourceExists = !!plan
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
  return {
    token: shareToken.token,
    url: shareLinkUrl(resourceType, shareToken.token, config.public.siteUrl)
  }
})

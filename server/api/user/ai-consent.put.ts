import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'

defineRouteMeta({
  openAPI: {
    tags: ['User'],
    summary: 'Give or withdraw the AI permission',
    description:
      'Stores whether the athlete allows sharing personal data with the AI provider, and the version of the text they answered. A withdrawal stops automatic AI processing.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['granted', 'version'],
            properties: {
              granted: { type: 'boolean' },
              version: { type: 'string' }
            }
          }
        }
      }
    },
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      403: { description: 'Not allowed while coaching another athlete' }
    }
  }
})

const bodySchema = z.object({
  granted: z.boolean(),
  version: z.string().trim().min(1).max(32)
})

export default defineEventHandler(async (event) => {
  const { id } = await requireAuth(event, ['profile:write'], { allowOAuth: 'official' })

  if (event.context.authType === 'session' && event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Only the athlete can give or withdraw this permission.'
    })
  }

  const parsed = bodySchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'granted and version are required' })
  }

  const user = await prisma.user.update({
    where: { id },
    data: {
      aiConsentGranted: parsed.data.granted,
      aiConsentVersion: parsed.data.version,
      aiConsentUpdatedAt: new Date()
    },
    select: { aiConsentGranted: true, aiConsentVersion: true, aiConsentUpdatedAt: true }
  })

  return {
    granted: user.aiConsentGranted,
    version: user.aiConsentVersion,
    updatedAt: user.aiConsentUpdatedAt
  }
})

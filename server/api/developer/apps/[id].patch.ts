import { requireAuth } from '../../../utils/auth-guard'
import { assertDeveloperRedirectUris } from '../../../utils/oauth/redirect-uri'
import { toDeveloperApp } from '../../../utils/oauth/developer-app'
import { oauthRepository } from '../../../utils/repositories/oauthRepository'
import { getEffectiveUserId } from '../../../utils/coaching'
import { logAction } from '../../../utils/audit'
import { getServerSession } from '../../../utils/session'
import { isSafeLinkUrl } from '../../../../shared/safe-url'
import { z } from 'zod/v3'

const updateAppSchema = z.object({
  name: z.string().min(3).max(50).optional(),
  sourceName: z.string().min(1).max(30).optional().nullable().or(z.literal('')),
  description: z.string().max(500).optional(),
  homepageUrl: z.string().max(2048).optional().nullable().or(z.literal('')),
  redirectUris: z.array(z.string().url()).min(1).max(10).optional(),
  webhookSecret: z.string().max(100).optional().nullable(),
  isPublic: z.boolean().optional()
})

defineRouteMeta({
  openAPI: {
    tags: ['Developer'],
    summary: 'Update OAuth Application',
    description: 'Updates details for a specific OAuth application.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string', minLength: 3, maxLength: 50 },
              sourceName: { type: 'string', minLength: 1, maxLength: 30, nullable: true },
              description: { type: 'string', maxLength: 500 },
              homepageUrl: { type: 'string', format: 'uri' },
              redirectUris: { type: 'array', items: { type: 'string', format: 'uri' } },
              isPublic: { type: 'boolean' }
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
                id: { type: 'string' },
                name: { type: 'string' },
                sourceName: { type: 'string', nullable: true },
                description: { type: 'string', nullable: true },
                homepageUrl: { type: 'string', nullable: true },
                logoUrl: { type: 'string', nullable: true },
                clientId: { type: 'string' },
                redirectUris: { type: 'array', items: { type: 'string' } },
                hasWebhookSecret: { type: 'boolean' },
                isTrusted: { type: 'boolean' },
                isOfficial: { type: 'boolean' },
                isPublic: { type: 'boolean' },
                isPublicClient: { type: 'boolean' },
                registrationType: { type: 'string' },
                createdAt: { type: 'string', format: 'date-time' },
                updatedAt: { type: 'string', format: 'date-time' }
              }
            }
          }
        }
      },
      400: { description: 'Bad Request' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Not Found' }
    }
  }
} as any)

export default defineEventHandler(async (event) => {
  await requireAuth(event)
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Developer apps cannot be changed while acting as an athlete'
    })
  }
  const userId = await getEffectiveUserId(event)
  const session = await getServerSession(event)
  const id = getRouterParam(event, 'id')
  const body = await readBody(event)

  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing app ID' })
  }

  const parsed = updateAppSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: parsed.error.issues[0]?.message || 'Invalid application input',
      data: parsed.error.flatten()
    })
  }
  const validatedData = parsed.data
  const existingApp = await oauthRepository.getApp(id)

  if (!existingApp) {
    throw createError({ statusCode: 404, message: 'Application not found' })
  }

  if (existingApp.ownerId !== userId) {
    throw createError({ statusCode: 403, message: 'You do not own this application' })
  }

  if (
    validatedData.homepageUrl &&
    validatedData.homepageUrl !== existingApp.homepageUrl &&
    !isSafeLinkUrl(validatedData.homepageUrl)
  ) {
    throw createError({
      statusCode: 400,
      message: 'Homepage URL must use http, https, or mailto'
    })
  }

  if (validatedData.redirectUris) {
    assertDeveloperRedirectUris(validatedData.redirectUris, existingApp.redirectUris)
  }

  const isAdmin = Boolean(session?.user?.isAdmin)
  if (
    validatedData.isPublic !== undefined &&
    validatedData.isPublic !== existingApp.isPublic &&
    !isAdmin
  ) {
    throw createError({
      statusCode: 403,
      message: 'Only admins can change OAuth app visibility'
    })
  }

  try {
    const updatedApp = await oauthRepository.updateApp(id, userId, {
      name: validatedData.name,
      sourceName: validatedData.sourceName === '' ? null : validatedData.sourceName,
      description: validatedData.description,
      homepageUrl: validatedData.homepageUrl === '' ? null : validatedData.homepageUrl,
      redirectUris: validatedData.redirectUris,
      webhookSecret: validatedData.webhookSecret,
      isPublic: isAdmin ? validatedData.isPublic : undefined
    })

    if (!updatedApp) {
      throw new Error('Application not found')
    }

    const auditMetadata = { ...validatedData }
    if (auditMetadata.webhookSecret) {
      auditMetadata.webhookSecret = '[REDACTED]'
    }

    await logAction({
      userId,
      action: 'OAUTH_APP_UPDATED',
      resourceType: 'OAuthApp',
      resourceId: id,
      metadata: { changes: auditMetadata },
      event
    })

    return toDeveloperApp(updatedApp)
  } catch (error: any) {
    throw createError({
      statusCode: error.message.includes('permission') ? 403 : 404,
      message: error.message
    })
  }
})

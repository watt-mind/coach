import { oauthRepository } from '../../utils/repositories/oauthRepository'
import { prisma } from '../../utils/db'

// Apps created before this date receive email without `profile:read`. The warning below
// shows which apps still rely on that, so the exception can be removed later.
const EMAIL_SCOPE_CUTOFF = new Date('2026-12-25T00:00:00.000Z')
const warnedAppIds = new Set<string>()

defineRouteMeta({
  openAPI: {
    tags: ['OAuth'],
    summary: 'Get User Information',
    description:
      'Returns profile information for the user associated with the provided access token.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                sub: { type: 'string' },
                name: { type: 'string' },
                email: {
                  type: 'string',
                  description: 'Requires the profile:read scope.'
                },
                picture: { type: 'string', nullable: true },
                ftp: {
                  type: 'integer',
                  nullable: true,
                  description: 'Requires the profile:read scope.'
                },
                weight: {
                  type: 'number',
                  nullable: true,
                  description: 'Requires the profile:read scope.'
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const authHeader = getHeader(event, 'Authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw createError({ statusCode: 401, message: 'Missing or invalid Authorization header' })
  }

  const tokenValue = authHeader.substring(7)
  const token = await oauthRepository.getAccessToken(tokenValue)

  if (!token || (token.accessTokenExpiresAt && token.accessTokenExpiresAt < new Date())) {
    throw createError({ statusCode: 401, message: 'Invalid or expired access token' })
  }

  const user = token.user

  if (user.deactivatedAt) {
    throw createError({ statusCode: 403, message: 'Account deactivated' })
  }

  // Update last used info
  await prisma.oAuthToken.update({
    where: { id: token.id },
    data: {
      lastUsedAt: new Date(),
      lastIp:
        getHeader(event, 'x-forwarded-for')?.toString().split(',')[0] ||
        event.node.req.socket.remoteAddress
    }
  })

  // Basic Profile (OpenID Connect compatible fields)
  const userInfo: any = {
    sub: user.id,
    name: user.name,
    picture: user.image
  }

  // Conditional fields based on scopes
  if (token.scopes.includes('profile:read')) {
    userInfo.email = user.email
    userInfo.ftp = user.ftp
    userInfo.weight = user.weight
  } else if (token.app.createdAt < EMAIL_SCOPE_CUTOFF) {
    userInfo.email = user.email
    if (!warnedAppIds.has(token.appId)) {
      warnedAppIds.add(token.appId)
      console.warn('[OAuth] userinfo returned email without profile:read', { appId: token.appId })
    }
  }

  return userInfo
})

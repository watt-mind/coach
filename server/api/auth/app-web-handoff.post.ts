import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import {
  createAppWebHandoff,
  sanitizeReturnTo,
  siteOriginForEvent
} from '../../utils/app-web-handoff'

defineRouteMeta({
  openAPI: {
    tags: ['Auth'],
    summary: 'Mint app→web session handoff',
    description:
      'Session- or API-key-authenticated mint of a one-time code that opens a Coach Watts web cookie session. OAuth bearer tokens are rejected, except from the official app.',
    responses: {
      200: {
        description: 'Handoff URL ready to open in the system browser',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                url: { type: 'string' },
                expiresIn: { type: 'number' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'OAuth bearer token of a third-party app, or acting as an athlete' }
    }
  }
})

export default defineEventHandler(async (event) => {
  // A handoff code establishes a full browser session, so it must never be
  // minted with a scoped third-party OAuth token: only with a cookie session,
  // a dedicated API key or our own companion app, which opens web pages this way.
  const user = await requireAuth(event, ['profile:write'], { allowOAuth: 'official' })
  if (event.context.authType === 'session' && event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Web sign-in handoff is not available while acting as an athlete'
    })
  }

  const body = await readBody(event).catch(() => ({}))
  const returnTo = sanitizeReturnTo(body?.returnTo)

  const { code, expiresIn } = await createAppWebHandoff(user.id)
  const origin = siteOriginForEvent(event)
  const url = `${origin}/api/auth/app-web-handoff/consume?code=${encodeURIComponent(code)}&returnTo=${encodeURIComponent(returnTo)}`

  return { url, expiresIn }
})

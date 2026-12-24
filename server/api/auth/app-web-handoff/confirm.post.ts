import { createError, setCookie } from 'h3'
import {
  createWebSessionForUser,
  isHttpsRequest,
  redeemPendingHandoff,
  requireSiteOrigin,
  sanitizeReturnTo,
  sessionCookieName,
  siteOriginForEvent
} from '../../../utils/app-web-handoff'

defineRouteMeta({
  openAPI: {
    tags: ['Auth'],
    summary: 'Confirm app→web sign-in',
    description: 'Creates the Auth.js session for the account shown on the confirmation page.',
    responses: {
      200: { description: 'Session cookie set; `url` is where to go next' },
      401: { description: 'Nothing to confirm, expired or already used' },
      403: { description: 'Request came from another origin' },
      409: { description: 'The pending account is not the one that was shown' }
    }
  }
})

export default defineEventHandler(async (event) => {
  requireSiteOrigin(event)
  const body = await readBody(event).catch(() => null)

  const userId = await redeemPendingHandoff(event)
  // Another link opened meanwhile replaces the pending account; only sign in the one shown.
  if (body?.userId !== userId) {
    throw createError({ statusCode: 409, message: 'The account to confirm has changed' })
  }

  const { sessionToken, expires } = await createWebSessionForUser(userId)
  const secure = isHttpsRequest(event)
  setCookie(event, sessionCookieName(secure), sessionToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure,
    expires
  })

  return { url: `${siteOriginForEvent(event)}${sanitizeReturnTo(body?.returnTo)}` }
})

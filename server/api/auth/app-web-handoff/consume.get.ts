import { sendRedirect } from 'h3'
import {
  consumeAppWebHandoff,
  createPendingHandoff,
  sanitizeReturnTo,
  siteOriginForEvent
} from '../../../utils/app-web-handoff'
import { findSessionUser } from '../../../utils/auth-account-linking'

defineRouteMeta({
  openAPI: {
    tags: ['Auth'],
    summary: 'Consume app→web session handoff',
    description:
      'Redeems a one-time handoff code and redirects to a page that asks the person to confirm the sign-in. A browser already signed in as that user goes straight to returnTo.',
    responses: {
      302: {
        description:
          'Redirect to the confirmation page, to returnTo when already signed in, or to login on invalid/expired code'
      }
    }
  }
})

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const code = typeof query.code === 'string' ? query.code : ''
  const returnTo = sanitizeReturnTo(query.returnTo)
  const origin = siteOriginForEvent(event)

  try {
    const userId = await consumeAppWebHandoff(code)
    const sessionUser = await findSessionUser(event)
    if (sessionUser?.id === userId) {
      return sendRedirect(event, `${origin}${returnTo}`, 302)
    }

    await createPendingHandoff(event, userId)
    return sendRedirect(
      event,
      `${origin}/auth/handoff?returnTo=${encodeURIComponent(returnTo)}`,
      302
    )
  } catch {
    return sendRedirect(event, `${origin}/login?callbackUrl=${encodeURIComponent(returnTo)}`, 302)
  }
})

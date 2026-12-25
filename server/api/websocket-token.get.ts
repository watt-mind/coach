import { requireAuth } from '../utils/auth-guard'
import { generateWsToken } from '../utils/ws-auth'

/**
 * Mint a short-lived WebSocket auth token.
 *
 * Supports cookie sessions (web) and OAuth Bearer / API keys (mobile companion)
 * via requireAuth. Granted OAuth scopes are embedded in the token so `/api/websocket`
 * can enforce chat:write for sending and the read scope of each delivered event (see
 * ws-event-scopes.ts). Session and API-key mints are unrestricted (`scopes: null`).
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, undefined, { allowOAuth: true })

  const isApp = event.context.authType === 'oauth'
  const scopes = isApp ? ((event.context.oauthScopes as string[]) ?? []) : null
  // The socket is closed when the user revokes this app.
  const appId = isApp ? (event.context.oauthAppId as string) : undefined

  // A coach or admin viewing as someone else: the socket also depends on their own account.
  const actorId =
    event.context.authType === 'session' ? event.context.session?.user?.originalUserId : undefined
  const isCoaching =
    event.context.authType === 'session' && Boolean(event.context.session?.user?.isCoaching)

  const token = isCoaching
    ? generateWsToken(user.id, scopes, actorId, appId, true)
    : generateWsToken(user.id, scopes, actorId, appId)
  return { token }
})

import { startOAuthConnection } from '../../../utils/oauth/state'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Authorize Whoop',
    description: 'Initiates the OAuth flow for Whoop integration. Redirects to Whoop.',
    responses: {
      302: { description: 'Redirect to Whoop' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  rejectWhileActingAsAthlete(session)

  const config = useRuntimeConfig()
  const clientId = process.env.WHOOP_CLIENT_ID
  const redirectUri = `${config.public.siteUrl || 'http://localhost:3099'}/api/integrations/whoop/callback`

  if (!clientId) {
    throw createError({
      statusCode: 500,
      message: 'WHOOP client ID not configured'
    })
  }

  // The callback only connects the account that started here
  const state = startOAuthConnection(event, 'whoop', session.user.id)

  // Build WHOOP OAuth authorization URL
  const authUrl = new URL('https://api.prod.whoop.com/oauth/oauth2/auth')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set(
    'scope',
    'offline read:recovery read:cycles read:sleep read:workout read:profile read:body_measurement'
  )
  authUrl.searchParams.set('state', state)

  // Redirect to WHOOP authorization page
  return sendRedirect(event, authUrl.toString())
})

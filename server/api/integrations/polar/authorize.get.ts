import { startOAuthConnection } from '../../../utils/oauth/state'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Authorize Polar',
    description: 'Initiates the OAuth flow for Polar integration. Redirects to Polar.',
    responses: {
      302: { description: 'Redirect to Polar' },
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
  const clientId = process.env.POLAR_CLIENT_ID
  const redirectUri = `${config.public.siteUrl || 'http://localhost:3099'}/api/integrations/polar/callback`

  if (!clientId) {
    throw createError({
      statusCode: 500,
      message: 'Polar client ID not configured'
    })
  }

  // The callback only connects the account that started here
  const state = startOAuthConnection(event, 'polar', session.user.id)

  // Build Polar OAuth authorization URL
  const authUrl = new URL('https://flow.polar.com/oauth2/authorization')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('scope', 'accesslink.read_all')
  authUrl.searchParams.set('state', state)

  // Redirect to Polar authorization page
  return sendRedirect(event, authUrl.toString())
})

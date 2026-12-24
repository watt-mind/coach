import { startOAuthConnection } from '../../../utils/oauth/state'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Authorize Oura',
    description: 'Initiates the OAuth flow for Oura integration. Redirects to Oura.',
    responses: {
      302: { description: 'Redirect to Oura' },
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
  const clientId = process.env.OURA_CLIENT_ID
  const redirectUri = `${config.public.siteUrl || 'http://localhost:3099'}/api/integrations/oura/callback`

  if (!clientId) {
    throw createError({
      statusCode: 500,
      message: 'OURA client ID not configured'
    })
  }

  // The callback only connects the account that started here
  const state = startOAuthConnection(event, 'oura', session.user.id)

  // Build Oura OAuth authorization URL
  const authUrl = new URL('https://cloud.ouraring.com/oauth/authorize')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  // Using full set of scopes for complete integration
  authUrl.searchParams.set('scope', 'email personal daily heartrate workout session tag spo2Daily')
  authUrl.searchParams.set('state', state)

  // Redirect to Oura authorization page
  return sendRedirect(event, authUrl.toString())
})

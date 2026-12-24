import { startOAuthConnection } from '../../../utils/oauth/state'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Ultrahuman authorize',
    description: 'Redirects the user to Ultrahuman for OAuth authorization.',
    responses: {
      302: { description: 'Redirect to Ultrahuman' },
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
  const clientId = process.env.ULTRAHUMAN_CLIENT_ID
  const redirectUri = `${config.public.siteUrl || 'http://localhost:3099'}/api/integrations/ultrahuman/callback`

  if (!clientId) {
    throw new Error('Ultrahuman Client ID not configured')
  }

  // The callback only connects the account that started here
  const state = startOAuthConnection(event, 'ultrahuman', session.user.id)

  const scopes = ['ring_data', 'cgm_data', 'profile']

  const authUrl = new URL('https://auth.ultrahuman.com/authorise')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('scope', scopes.join(' '))
  authUrl.searchParams.set('state', state)

  return sendRedirect(event, authUrl.toString())
})

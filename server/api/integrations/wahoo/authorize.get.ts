import { startOAuthConnection } from '../../../utils/oauth/state'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Authorize Wahoo',
    description: 'Initiates the OAuth flow for Wahoo integration. Redirects to Wahoo.',
    responses: {
      302: { description: 'Redirect to Wahoo' },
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
  const clientId = process.env.WAHOO_CLIENT_ID
  const redirectUri = `${config.public.siteUrl || 'http://localhost:3099'}/api/integrations/wahoo/callback`

  if (!clientId) {
    throw createError({
      statusCode: 500,
      message: 'Wahoo client ID not configured'
    })
  }

  // The callback only connects the account that started here
  const state = startOAuthConnection(event, 'wahoo', session.user.id)

  // Build Wahoo OAuth authorization URL
  const authUrl = new URL('https://api.wahooligan.com/oauth/authorize')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set(
    'scope',
    'user_read user_write email workouts_read workouts_write plans_read plans_write routes_read routes_write power_zones_read power_zones_write offline_data'
  )
  authUrl.searchParams.set('state', state)

  // Redirect to Wahoo authorization page
  return sendRedirect(event, authUrl.toString())
})

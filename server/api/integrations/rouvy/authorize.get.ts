import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { defineEventHandler, sendRedirect, createError } from 'h3'
import { startOAuthConnection } from '../../../utils/oauth/state'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  rejectWhileActingAsAthlete(event.context.session)
  const config = useRuntimeConfig()

  const clientId = process.env.ROUVY_CLIENT_ID
  const redirectUri = `${config.public.siteUrl || 'http://localhost:3000'}/api/integrations/rouvy/callback`

  if (!clientId) {
    throw createError({
      statusCode: 500,
      message: 'ROUVY client ID not configured'
    })
  }

  // The callback only connects the account that started here
  const state = startOAuthConnection(event, 'rouvy', user.id)

  // Build ROUVY OAuth authorization URL
  const authUrl = new URL('https://api.rouvy.com/oauth/authorize')
  authUrl.searchParams.set('clientId', clientId)
  authUrl.searchParams.set('redirectUri', redirectUri)
  authUrl.searchParams.set('responseType', 'code')
  authUrl.searchParams.set('state', state)

  // Redirect to ROUVY authorization page
  return sendRedirect(event, authUrl.toString())
})

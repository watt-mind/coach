import { requireAuth } from '../../../utils/auth-guard'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { oauthRepository } from '../../../utils/repositories/oauthRepository'
import { logAction } from '../../../utils/audit'
import { APP_ACCESS_REVOKED_EVENT, sendToUser } from '../../../utils/ws-state'

defineRouteMeta({
  openAPI: {
    tags: ['OAuth'],
    summary: 'Revoke Application Access',
    description: "Revokes a third-party application's access to the user's data.",
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Not Found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event, undefined, { allowOAuth: false })
  rejectWhileActingAsAthlete(await getServerSession(event))
  const appId = getRouterParam(event, 'appId')

  if (!appId) {
    throw createError({ statusCode: 400, message: 'Missing appId' })
  }

  const hadConsent = await oauthRepository.revokeAppAccess(userId, appId)
  // Best effort: open sockets also check the app's access before each chat message.
  try {
    await sendToUser(userId, { type: APP_ACCESS_REVOKED_EVENT, appId })
  } catch (error) {
    console.error('Failed to announce the revoked app access:', error)
  }
  if (!hadConsent) {
    throw createError({ statusCode: 404, message: 'Access record not found' })
  }

  await logAction({
    userId,
    action: 'OAUTH_ACCESS_REVOKED',
    resourceType: 'OAuthApp',
    resourceId: appId,
    event
  })

  return { success: true }
})

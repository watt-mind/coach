import { requireAuth } from '../../utils/auth-guard'

defineRouteMeta({
  openAPI: {
    tags: ['User'],
    summary: 'Get the AI permission',
    description:
      'Whether the athlete allows sharing personal data with the AI provider. `granted` is null if they never answered.',
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:read'])

  return {
    granted: user.aiConsentGranted,
    version: user.aiConsentVersion,
    updatedAt: user.aiConsentUpdatedAt
  }
})

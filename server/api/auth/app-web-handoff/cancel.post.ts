import { cancelPendingHandoff, requireSiteOrigin } from '../../../utils/app-web-handoff'

defineRouteMeta({
  openAPI: {
    tags: ['Auth'],
    summary: 'Cancel app→web sign-in',
    description: 'Discards the sign-in waiting for confirmation. The current session is kept.',
    responses: {
      200: { description: 'Discarded' },
      403: { description: 'Request came from another origin' }
    }
  }
})

export default defineEventHandler(async (event) => {
  requireSiteOrigin(event)
  await cancelPendingHandoff(event)
  return { success: true }
})

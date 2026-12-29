import { rejectCredentialsForOthers } from '../../utils/acting-as-athlete'
import { getServerSession } from '../../utils/session'
import { listSharedResources } from '../../utils/share-links'

defineRouteMeta({
  openAPI: {
    tags: ['Share'],
    summary: 'List shared resources',
    description: 'Everything the signed-in athlete shares with a link that still works.',
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' },
      403: { description: 'Not available while acting as an athlete' }
    }
  }
})

// Only for the web app: a link opens the resource, whatever scopes an app has.
export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }
  rejectCredentialsForOthers(session)

  return listSharedResources(session.user.id, useRuntimeConfig(event).public.siteUrl)
})

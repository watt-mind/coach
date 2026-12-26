import { requireAuth } from '../../utils/auth-guard'
import { subscriptionSummary } from '../../utils/provider-subscriptions'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:read'])
  if (event.context?.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Billing is not available while acting as an athlete'
    })
  }
  return subscriptionSummary(user.id)
})

import { requireAuth } from '../../utils/auth-guard'
import { reconcileRevenueCatSubscriber } from '../../utils/revenuecat'
import { subscriptionSummary } from '../../utils/provider-subscriptions'
import { withActingAdmin } from '../../utils/audit'
import { auditLogRepository } from '../../utils/repositories/auditLogRepository'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  if (event.context?.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Billing is not available while acting as an athlete'
    })
  }
  await reconcileRevenueCatSubscriber(user.id, undefined, { keepMissing: true })
  await auditLogRepository.log({
    userId: user.id,
    action: 'SUBSCRIPTION_FOREGROUND_RECONCILED',
    resourceType: 'SUBSCRIPTION',
    metadata: withActingAdmin(undefined, event)
  })
  return subscriptionSummary(user.id)
})

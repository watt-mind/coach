import type { SubscriptionTier } from '@prisma/client'
import { dispatchTask } from './task-dispatcher'

/**
 * Welcomes a new subscriber. The webhook and the sync after the checkout can both be first, so both
 * call this; the key keeps it at one email per subscription. Never throws.
 */
export async function sendSubscriptionStartedEmail(
  user: { id: string; name?: string | null },
  tier: SubscriptionTier,
  subscriptionId: string
) {
  try {
    await dispatchTask('send-email', {
      userId: user.id,
      templateKey: 'SubscriptionStarted',
      eventKey: `SUBSCRIPTION_STARTED_${tier}`,
      idempotencyKey: `stripe-subscription-started:${subscriptionId}`,
      audience: 'TRANSACTIONAL',
      subject: `Welcome to Coach Watts ${tier}!`,
      props: {
        name: user.name || 'Athlete',
        tier,
        unsubscribeUrl: `${process.env.NUXT_PUBLIC_SITE_URL || 'https://coachwatts.com'}/profile/settings?tab=communication`
      }
    })
  } catch (error) {
    console.error('Failed to trigger subscription email', error)
  }
}

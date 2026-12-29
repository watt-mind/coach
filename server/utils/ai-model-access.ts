import { prisma } from './db'
import { getUserEntitlements } from './entitlements'
import { getActivePromotionalGrant } from './partner-campaigns'

/** In a background worker of a server that sells nothing. The web server knows this by itself. */
const isWorkerWithoutBilling = () =>
  typeof useRuntimeConfig !== 'function' &&
  !process.env.NUXT_STRIPE_SECRET_KEY &&
  !process.env.STRIPE_SECRET_KEY

/**
 * The analysis level to use for a user who chose `preference`. The paid levels need Pro. The choice
 * itself stays stored, so that it counts again when a plan that ended is renewed.
 */
export async function resolveModelPreference(userId: string, preference: string): Promise<string> {
  if (preference === 'flash' || isWorkerWithoutBilling()) return preference

  const [user, grant] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        subscriptionTier: true,
        subscriptionStatus: true,
        subscriptionPeriodEnd: true,
        trialEndsAt: true
      }
    }),
    getActivePromotionalGrant(userId)
  ])
  if (!user) return 'flash'

  const { aiModel } = getUserEntitlements({ ...user, promotionalGrantTier: grant?.tier ?? null })
  return aiModel === 'pro' ? preference : 'flash'
}

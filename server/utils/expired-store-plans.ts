import { prisma } from './db'
import { reconcileRevenueCatSubscriber, type RevenueCatConfig } from './revenuecat'

/** Stores report a renewal within this time, so a plan is only checked after it. */
const RENEWAL_DELAY_MS = 24 * 60 * 60_000

// Background workers have no Nuxt runtime config. Nuxt's own names win there too, and differ:
// `revenueCat...` in nuxt.config.ts is NUXT_REVENUE_CAT_... in the environment.
const env = (name: string) =>
  process.env[`NUXT_${name.replace('REVENUECAT', 'REVENUE_CAT')}`] || process.env[name] || ''

export function revenueCatConfigFromEnv(): RevenueCatConfig {
  return {
    revenueCatApiBaseUrl: env('REVENUECAT_API_BASE_URL'),
    revenueCatSecretApiKey: env('REVENUECAT_SECRET_API_KEY'),
    revenueCatAcceptSandbox: env('REVENUECAT_ACCEPT_SANDBOX'),
    subscriptionSupporterProductIds: env('SUBSCRIPTION_SUPPORTER_PRODUCT_IDS'),
    subscriptionProProductIds: env('SUBSCRIPTION_PRO_PRODUCT_IDS')
  }
}

/**
 * An active plan gives access whatever its end date, so one whose last store event never arrived
 * would stay forever. One that RevenueCat lists as expired or refunded ends. When RevenueCat
 * cannot be read, or does not list the plan, the plan stays and the check counts as failed.
 */
export async function reconcileExpiredStorePlans(config: RevenueCatConfig) {
  const before = new Date(Date.now() - RENEWAL_DELAY_MS)
  const users = await prisma.user.findMany({
    where: {
      subscriptionStatus: 'ACTIVE',
      subscriptionPeriodEnd: { lt: before },
      providerSubscriptions: {
        some: {
          provider: { in: ['APPLE', 'GOOGLE'] },
          status: 'ACTIVE',
          entitlementEnd: { lt: before }
        }
      }
    },
    select: { id: true }
  })

  let failed = 0
  for (const user of users) {
    try {
      const { missingIds } = await reconcileRevenueCatSubscriber(user.id, config, {
        keepMissing: true
      })
      if (missingIds.length > 0) failed++
    } catch (error) {
      failed++
      console.error(`Could not check the store plan of user ${user.id}`, error)
    }
  }
  return { checked: users.length, failed }
}

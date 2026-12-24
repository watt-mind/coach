import 'dotenv/config'
import Stripe from 'stripe'
import { prisma } from '../server/utils/db'
import {
  hasKeptOldStripePlan,
  isUnknownToStripe,
  keepOldStripePlan
} from '../server/utils/old-stripe-plan'
import { ensureLegacyStripeSubscription } from '../server/utils/provider-subscriptions'

/** Keep the active plans that Stripe has no record of, and list the user ids. */
async function keepOldStripePlans(
  stripe: Stripe,
  users: { id: string; stripeSubscriptionId: string | null }[]
) {
  const unknown: string[] = []
  let knownCount = 0
  for (const user of users) {
    if (!(await hasKeptOldStripePlan(user.id))) continue
    try {
      await stripe.subscriptions.retrieve(user.stripeSubscriptionId!)
      knownCount++
    } catch (error) {
      if (!isUnknownToStripe(error)) throw error
      unknown.push(user.id)
    }
  }
  if (unknown.length === 0) return
  if (knownCount === 0) {
    console.warn(
      `Stripe knows none of the ${unknown.length} active plan(s). Check that its key belongs to this database; nothing was marked and all plans stay.`
    )
    return
  }
  console.log(`Old Stripe account, kept (${unknown.length}):`)
  for (const id of unknown) {
    await keepOldStripePlan(stripe, id)
    console.log(id)
  }
}

async function main() {
  const users = await prisma.user.findMany({
    where: { stripeSubscriptionId: { not: null } },
    select: { id: true, stripeSubscriptionId: true }
  })
  for (const user of users) await ensureLegacyStripeSubscription(user.id)
  console.log(`Backfilled ${users.length} Stripe subscription owner(s).`)

  const secretKey = process.env.NUXT_STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY
  if (!secretKey) {
    console.warn('No Stripe key: plans from the old Stripe account were kept but not listed.')
    return
  }
  await keepOldStripePlans(new Stripe(secretKey, { apiVersion: '2025-12-15.clover' as any }), users)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

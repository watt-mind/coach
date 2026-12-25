import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import Stripe from 'stripe'
import { readStripePlans } from '../../server/utils/stripe-plan-tier'
import { applyRefundHold, readPaidStripeSubscriptions } from '../../server/utils/stripe-refunds'
import {
  isUnknownToStripe,
  keepOldStripePlan,
  readStripeCustomer,
  type OldStripePlanResult
} from '../../server/utils/old-stripe-plan'
import { isProviderSubscriptionEntitled } from '../../shared/provider-subscriptions'
import {
  endedStripeSubscriptionIds,
  endStripeSubscriptions,
  findCurrentStripeSubscription,
  previewStripeSubscription,
  recordStripeSubscription,
  stripeSyncTime,
  toStripeProviderState
} from '../../server/utils/stripe-subscription-sync'

const syncCommand = new Command('sync')
  .description('Audit and sync user subscription statuses with Stripe')
  .option('--prod', 'Use production database and Stripe keys')
  .option('--fix', 'Automatically update database to match Stripe status')
  .option('--email <email>', 'Sync a specific user by email')
  .action(async (options) => {
    const isProd = options.prod
    const fix = options.fix
    const specificEmail = options.email

    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL
    const stripeSecretKey = isProd
      ? process.env.STRIPE_PROD_SECRET_KEY
      : process.env.STRIPE_SECRET_KEY

    if (isProd) {
      console.log(chalk.yellow('⚠️  Using PRODUCTION environment.'))
    } else {
      console.log(chalk.blue('Using DEVELOPMENT environment.'))
    }

    if (!connectionString) {
      console.error(chalk.red('Error: Database connection string is not defined.'))
      process.exit(1)
    }

    if (!stripeSecretKey) {
      console.error(chalk.red('Error: Stripe secret key is not defined.'))
      process.exit(1)
    }

    const envPrice = (key: string) =>
      isProd
        ? process.env[`STRIPE_PROD_${key}`] || process.env[`STRIPE_${key}`]
        : process.env[`STRIPE_${key}`]

    const tierConfig = {
      stripeSupporterProductId: envPrice('SUPPORTER_PRODUCT_ID'),
      stripeSupporterMonthlyPriceId: envPrice('SUPPORTER_MONTHLY_PRICE_ID'),
      stripeSupporterAnnualPriceId: envPrice('SUPPORTER_ANNUAL_PRICE_ID'),
      stripeSupporterMonthlyEurPriceId: envPrice('SUPPORTER_MONTHLY_EUR_PRICE_ID'),
      stripeSupporterAnnualEurPriceId: envPrice('SUPPORTER_ANNUAL_EUR_PRICE_ID'),
      stripeProProductId: envPrice('PRO_PRODUCT_ID'),
      stripeProMonthlyPriceId: envPrice('PRO_MONTHLY_PRICE_ID'),
      stripeProAnnualPriceId: envPrice('PRO_ANNUAL_PRICE_ID'),
      stripeProMonthlyEurPriceId: envPrice('PRO_MONTHLY_EUR_PRICE_ID'),
      stripeProAnnualEurPriceId: envPrice('PRO_ANNUAL_EUR_PRICE_ID'),
      subscriptionSupporterProductIds: process.env.SUBSCRIPTION_SUPPORTER_PRODUCT_IDS,
      subscriptionProProductIds: process.env.SUBSCRIPTION_PRO_PRODUCT_IDS
    }

    const stripe = new Stripe(stripeSecretKey, {
      apiVersion: '2025-01-27.acacia' as any
    })

    const pool = new pg.Pool({
      connectionString,
      // Without --fix the database itself refuses every write.
      ...(fix ? {} : { options: '-c default_transaction_read_only=on' })
    })
    const adapter = new PrismaPg(pool)
    const prisma = new PrismaClient({ adapter })
    // The shared subscription helpers must use the database chosen above.
    globalThis.prismaGlobalV2 = prisma

    try {
      if (!fix) {
        const { rows } = await pool.query('SHOW transaction_read_only')
        if (rows[0]?.transaction_read_only !== 'on') {
          throw new Error('The database connection is not read-only. Nothing was checked.')
        }
        console.log(chalk.blue('Read-only: run with --fix to change anything.'))
      }

      console.log(chalk.blue('Fetching users with Stripe data...'))

      const users = await prisma.user.findMany({
        where: {
          AND: [specificEmail ? { email: specificEmail } : {}, { stripeCustomerId: { not: null } }]
        },
        select: {
          id: true,
          email: true,
          name: true,
          subscriptionTier: true,
          subscriptionStatus: true,
          subscriptionPeriodEnd: true,
          stripeSubscriptionId: true,
          stripeCustomerId: true,
          providerSubscriptions: true
        }
      })

      if (users.length === 0) {
        console.log(chalk.yellow('No users with stripeCustomerId found.'))
        return
      }

      console.log(chalk.blue(`Auditing ${users.length} user(s)...`))

      const results: any[] = []
      const keptUserIds: string[] = []
      let fixCount = 0
      let errorCount = 0
      const endingEmails: string[] = []
      let knownCustomerCount = 0
      let unknownCustomerCount = 0
      const keptPlanMarks: (() => Promise<unknown>)[] = []

      const reportOldPlan = (userId: string, plan: OldStripePlanResult['plan']) => {
        if (plan === 'kept') {
          keptUserIds.push(userId)
          console.log(chalk.cyan('old Stripe account, kept'))
        } else if (plan === 'running') {
          console.log(chalk.cyan('unknown to Stripe, paid until the stored end date'))
        } else {
          console.log(chalk.yellow('paid under another Stripe customer, not changed'))
        }
      }

      for (const u of users) {
        process.stdout.write(`Checking ${u.email}... `)

        if (u.subscriptionStatus === 'CONTRIBUTOR') {
          console.log(chalk.blue('SKIPPED (lifetime contributor)'))
          continue
        }

        try {
          const syncedAt = stripeSyncTime()
          const subscriptions = await stripe.subscriptions
            .list({
              customer: u.stripeCustomerId!,
              status: 'all',
              expand: ['data.items.data.price'],
              limit: 100
            })
            .catch(async (error) => {
              if (!isUnknownToStripe(error)) throw error
              // A customer deleted in this account is reported, as before.
              if ((await readStripeCustomer(stripe, u.stripeCustomerId!)) !== 'unknown') throw error
              return null
            })
          if (!subscriptions) {
            unknownCustomerCount++
            const oldPlan = await keepOldStripePlan(stripe, u.id, { write: false })
            if (oldPlan) keptPlanMarks.push(() => keepOldStripePlan(stripe, u.id))
            if (oldPlan) reportOldPlan(u.id, oldPlan.plan)
            else console.log(chalk.yellow('customer unknown to Stripe, no plan to keep'))
            continue
          }
          knownCustomerCount++

          const { plans, hasUnknownLive } = await readStripePlans(
            stripe,
            subscriptions.data,
            tierConfig
          )
          const current = findCurrentStripeSubscription(plans.map((plan) => plan.subscription))
          const endedIds = endedStripeSubscriptionIds(subscriptions.data)
          if (!current && hasUnknownLive) {
            console.log(
              chalk.yellow('paid for an unknown product; only ended subscriptions are closed')
            )
            const endsStoredPlan =
              endedIds.includes(u.stripeSubscriptionId ?? '') ||
              u.providerSubscriptions.some(
                (row) =>
                  row.provider === 'STRIPE' &&
                  endedIds.includes(row.externalId) &&
                  !['EXPIRED', 'REVOKED'].includes(row.status)
              )
            if (endsStoredPlan) endingEmails.push(u.email)
            if (fix && endedIds.length > 0) {
              const knownIds = subscriptions.data.map((item) => item.id)
              await keepOldStripePlan(stripe, u.id, { knownIds })
              await endStripeSubscriptions(u.id, endedIds, syncedAt)
            }
            continue
          }
          const { state, paymentSettled } = current
            ? await applyRefundHold(
                stripe,
                toStripeProviderState(
                  current,
                  plans.find((plan) => plan.subscription.id === current.id)!.tier
                )
              )
            : { state: null, paymentSettled: false }
          const others = current
            ? await readPaidStripeSubscriptions(stripe, subscriptions.data, current.id, tierConfig)
            : []

          if (others.length === 0 && !(state && isProviderSubscriptionEntitled(state))) {
            const knownIds = subscriptions.data.map((item) => item.id)
            const oldPlan = await keepOldStripePlan(stripe, u.id, { knownIds, write: false })
            if (oldPlan) {
              keptPlanMarks.push(() => keepOldStripePlan(stripe, u.id, { knownIds }))
              reportOldPlan(u.id, oldPlan.plan)
              continue
            }
          }
          const { expected, hasMismatch } = previewStripeSubscription(
            u,
            u.providerSubscriptions,
            state,
            endedIds,
            others.map((other) => other.state)
          )

          if (hasMismatch) {
            console.log(chalk.red('MISMATCH'))
            results.push({
              Email: u.email,
              'DB Tier': u.subscriptionTier,
              'Expected Tier': expected.subscriptionTier,
              'DB Status': u.subscriptionStatus,
              'Expected Status': expected.subscriptionStatus,
              'DB End': u.subscriptionPeriodEnd?.toISOString().split('T')[0] ?? 'NONE',
              'Expected End': expected.subscriptionPeriodEnd?.toISOString().split('T')[0] ?? 'NONE',
              'Stripe Status': current?.status ?? 'NONE',
              'DB Sub ID': u.stripeSubscriptionId
                ? `${u.stripeSubscriptionId.substring(0, 8)}...`
                : 'NONE',
              'Stripe Sub ID': current ? `${current.id.substring(0, 8)}...` : 'NONE'
            })

            if (fix) {
              await recordStripeSubscription(
                u.id,
                state,
                syncedAt,
                endedIds,
                paymentSettled,
                others
              )
              fixCount++
            }
          } else {
            console.log(chalk.green('OK'))
          }
        } catch (err: any) {
          errorCount++
          console.log(chalk.yellow(`ERROR: ${err.message}`))
        }
      }

      if (knownCustomerCount === 0 && unknownCustomerCount > 1) {
        console.warn(
          chalk.yellow(
            'Stripe knows none of these customers. Check that its key belongs to this database; no plan was marked and all plans stay.'
          )
        )
      } else if (fix) {
        for (const mark of keptPlanMarks) {
          await mark().catch((error) => console.error(chalk.red(`ERROR: ${error.message}`)))
        }
      }

      if (keptUserIds.length > 0) {
        console.log('\n' + chalk.bold(`Old Stripe account, kept (${keptUserIds.length}):`))
        for (const id of keptUserIds) console.log(id)
      }

      if (endingEmails.length > 0) {
        // What is left depends on the other rows, so the outcome is not predicted here.
        console.log(
          '\n' +
            chalk.bold(
              `${fix ? 'Closed' : '--fix closes'} an ended subscription, can lose access, check by hand (${endingEmails.length}):`
            )
        )
        for (const email of endingEmails) console.log(email)
      }

      if (results.length > 0) {
        console.log('\n' + chalk.bold('Discrepancies Found:'))
        console.table(results)

        if (fix) {
          console.log(chalk.green(`\n✅ Fixed ${fixCount} user(s).`))
        } else {
          console.log(
            chalk.yellow(`\nFound ${results.length} discrepancy(ies). Run with --fix to resolve.`)
          )
        }
      } else if (errorCount === 0 && endingEmails.length === 0) {
        console.log(chalk.green('\n✅ No discrepancies found. All users are in sync with Stripe.'))
      }
      if (errorCount > 0) {
        console.log(chalk.red(`\n${errorCount} user(s) could not be checked, see ERROR above.`))
      }
    } catch (e: any) {
      console.error(chalk.red('\nFatal Error:'), e.message)
      process.exit(1)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default syncCommand

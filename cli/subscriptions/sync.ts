import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import Stripe from 'stripe'
import { resolveSubscriptionTier } from '../../server/utils/subscription-tier'
import { isProviderSubscriptionEntitled } from '../../shared/provider-subscriptions'
import {
  findCurrentStripeSubscription,
  keepEarlierStripeAccountPlan,
  previewStripeSubscription,
  recordStripeSubscription,
  stripeSyncTime,
  toStripeProviderState
} from '../../server/utils/stripe-subscription-sync'

const syncCommand = new Command('sync')
  .description('Audit and sync user subscription statuses with Stripe')
  .option('--prod', 'Use production database and Stripe keys')
  .option('--fix', 'Automatically update database to match Stripe status')
  .option('--keep-earlier', 'Only store the plans of the earlier Stripe account, fix nothing else')
  .option('--email <email>', 'Sync a specific user by email')
  .action(async (options) => {
    const isProd = options.prod
    const fix = options.fix && !options.keepEarlier
    const keepEarlier = options.fix || options.keepEarlier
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
      stripeProAnnualEurPriceId: envPrice('PRO_ANNUAL_EUR_PRICE_ID')
    }

    const stripe = new Stripe(stripeSecretKey, {
      apiVersion: '2025-01-27.acacia' as any
    })

    const pool = new pg.Pool({ connectionString })
    const adapter = new PrismaPg(pool)
    const prisma = new PrismaClient({ adapter })
    // The shared subscription helpers must use the database chosen above.
    globalThis.prismaGlobalV2 = prisma

    try {
      console.log(chalk.blue('Fetching users with Stripe data...'))

      const users = await prisma.user.findMany({
        where: {
          AND: [
            specificEmail ? { email: specificEmail } : {},
            {
              OR: [
                { stripeCustomerId: { not: null } },
                { stripeSubscriptionId: { not: null } },
                { subscriptionStatus: 'ACTIVE', subscriptionTier: { not: 'FREE' } }
              ]
            }
          ]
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
        console.log(chalk.yellow('No users with Stripe data found.'))
        return
      }

      console.log(chalk.blue(`Auditing ${users.length} user(s)...`))

      const results: any[] = []
      let fixCount = 0
      let keptCount = 0

      for (const u of users) {
        process.stdout.write(`Checking ${u.email}... `)

        if (u.subscriptionStatus === 'CONTRIBUTOR') {
          console.log(chalk.blue('SKIPPED (lifetime contributor)'))
          continue
        }

        try {
          const syncedAt = stripeSyncTime()
          let missingCustomer: unknown = null
          let subscriptions: Stripe.Subscription[] = []
          if (u.stripeCustomerId) {
            try {
              const listed = await stripe.subscriptions.list({
                customer: u.stripeCustomerId,
                status: 'all',
                expand: ['data.items.data.price'],
                limit: 100
              })
              subscriptions = listed.data
            } catch (error: any) {
              if (error?.code !== 'resource_missing') throw error
              missingCustomer = error
            }
          }

          const current = findCurrentStripeSubscription(subscriptions)
          const state = current
            ? toStripeProviderState(
                current,
                await resolveSubscriptionTier(current.items.data[0], tierConfig, stripe)
              )
            : null

          const keptTier =
            state && isProviderSubscriptionEntitled(state)
              ? null
              : await keepEarlierStripeAccountPlan(stripe, u.id, subscriptions, syncedAt, {
                  dryRun: !keepEarlier
                })
          if (keptTier) {
            console.log(chalk.blue(`KEPT (${keptTier} from the earlier Stripe account)`))
            keptCount++
            continue
          }
          if (missingCustomer) throw missingCustomer
          if (!u.stripeCustomerId) {
            console.log(chalk.blue('SKIPPED (no Stripe customer)'))
            continue
          }

          const { expected, hasMismatch } = previewStripeSubscription(
            u,
            u.providerSubscriptions,
            state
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
              await recordStripeSubscription(u.id, state, syncedAt)
              fixCount++
            }
          } else {
            console.log(chalk.green('OK'))
          }
        } catch (err: any) {
          console.log(chalk.yellow(`ERROR: ${err.message}`))
        }
      }

      console.log(
        chalk.blue(`\nKept ${keptCount} plan(s) that the current Stripe account does not know.`)
      )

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
      } else {
        console.log(chalk.green('\n✅ No discrepancies found. All users are in sync with Stripe.'))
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

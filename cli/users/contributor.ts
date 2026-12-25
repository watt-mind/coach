import { Command } from 'commander'
import chalk from 'chalk'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import {
  grantLifetimeSubscription,
  isLifetimeSubscriber,
  revokeLifetimeSubscription
} from '../../server/utils/lifetime-subscription'

const contributorCommand = new Command('contributor').description('Manage contributor access')

contributorCommand
  .command('add')
  .description('Grant CONTRIBUTOR status (Lifetime Pro) to a user')
  .addHelpText(
    'after',
    '\nThis command does not ask Stripe. For a user with a paid Stripe plan, first run\n`cw:cli subscriptions sync --fix --email <email>`, so that a plan from the old Stripe account is\nmarked and comes back when the access is revoked. The admin page does this by itself.'
  )
  .argument('<email>', 'User email address')
  .option('--prod', 'Use production database')
  .action(async (email, options) => {
    const isProd = options.prod
    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL

    if (isProd) {
      console.log(chalk.yellow('⚠️  Using PRODUCTION database.'))
    } else {
      console.log(chalk.blue('Using DEVELOPMENT database.'))
    }

    const pool = new pg.Pool({ connectionString })
    const adapter = new PrismaPg(pool)
    const prisma = new PrismaClient({ adapter })
    // The shared subscription helpers must use the database chosen above.
    globalThis.prismaGlobalV2 = prisma

    try {
      console.log(`Granting CONTRIBUTOR status to ${email}...`)

      const { id } = await prisma.user.findUniqueOrThrow({ where: { email } })
      const user = await grantLifetimeSubscription(id)

      console.log(chalk.green(`✅ User ${user.email} is now a CONTRIBUTOR with PRO access.`))
    } catch (e) {
      console.error(chalk.red('Error updating user:'), e)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

contributorCommand
  .command('remove')
  .description('Revoke CONTRIBUTOR status (a plan that is still paid stays)')
  .argument('<email>', 'User email address')
  .option('--prod', 'Use production database')
  .action(async (email, options) => {
    const isProd = options.prod
    const connectionString = isProd ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL

    const pool = new pg.Pool({ connectionString })
    const adapter = new PrismaPg(pool)
    const prisma = new PrismaClient({ adapter })
    // The shared subscription helpers must use the database chosen above.
    globalThis.prismaGlobalV2 = prisma

    try {
      console.log(`Revoking CONTRIBUTOR status from ${email}...`)

      const current = await prisma.user.findUniqueOrThrow({ where: { email } })
      if (!isLifetimeSubscriber(current)) {
        console.log(chalk.yellow(`${email} has no lifetime access. Nothing was changed.`))
        return
      }
      const user = await revokeLifetimeSubscription(current.id)

      console.log(chalk.green(`✅ User ${user.email} is now on ${user.subscriptionTier} tier.`))
    } catch (e) {
      console.error(chalk.red('Error updating user:'), e)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default contributorCommand

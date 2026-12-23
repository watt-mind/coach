import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { PrismaClient, type Prisma } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import {
  INVITE_TEMPLATE_KEYS,
  PERSONAL_EMAIL_IDEMPOTENCY_KEY,
  REDACTED_EMAIL_DELIVERY
} from '../../server/utils/email-delivery-redaction'

const BATCH_SIZE = 500

const WITHOUT_USER = { userId: null, toEmail: { not: '' } } satisfies Prisma.EmailDeliveryWhereInput
const INVITES = { ...WITHOUT_USER, templateKey: { in: INVITE_TEMPLATE_KEYS } }
const OF_DELETED_ACCOUNTS = { ...WITHOUT_USER, templateKey: { notIn: INVITE_TEMPLATE_KEYS } }

/**
 * Counts the deliveries of deleted accounts and, with `apply`, clears their content in batches.
 * Invitations also go to people without an account, so an invitation is only cleared together
 * with another delivery of a deleted account to the same address.
 */
export async function redactOrphanedEmailDeliveries(
  prisma: Pick<PrismaClient, 'emailDelivery' | '$transaction'>,
  { apply = false } = {}
) {
  const found = await prisma.emailDelivery.count({ where: OF_DELETED_ACCOUNTS })
  let redacted = 0
  while (apply) {
    const batch = await prisma.emailDelivery.findMany({
      where: OF_DELETED_ACCOUNTS,
      select: { id: true, toEmail: true },
      take: BATCH_SIZE
    })
    if (batch.length === 0) break
    // Invitations keep the address as it was typed. The match without case is a LIKE pattern
    // in Postgres, so its wildcards are escaped.
    const addresses = [...new Set(batch.map((row) => row.toEmail.toLowerCase()))]
    const where: Prisma.EmailDeliveryWhereInput = {
      userId: null,
      OR: [
        { id: { in: batch.map((row) => row.id) } },
        {
          templateKey: { in: INVITE_TEMPLATE_KEYS },
          OR: addresses.map((address) => ({
            toEmail: {
              equals: address.replace(/[\\%_]/g, '\\$&'),
              mode: 'insensitive' as const
            }
          }))
        }
      ]
    }
    const [, { count }] = await prisma.$transaction([
      prisma.emailDelivery.updateMany({
        where: { AND: [where, PERSONAL_EMAIL_IDEMPOTENCY_KEY] },
        data: { idempotencyKey: null }
      }),
      prisma.emailDelivery.updateMany({ where, data: REDACTED_EMAIL_DELIVERY })
    ])
    redacted += count
  }
  const invites = await prisma.emailDelivery.count({ where: INVITES })
  return { found, redacted, invites }
}

const redactOrphanedCommand = new Command('redact-orphaned')
  .description('Clear addresses, content and template data of email deliveries of deleted accounts')
  .option('--prod', 'Use production database')
  .option('--apply', 'Write the changes (default: only count the affected rows)')
  .action(async (options) => {
    const connectionString = options.prod ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL

    if (options.prod) {
      console.log(chalk.yellow('⚠️  Using PRODUCTION database.'))
    } else {
      console.log(chalk.blue('Using DEVELOPMENT database.'))
    }

    if (!connectionString) {
      console.error(chalk.red('Error: Database connection string is not defined.'))
      process.exit(1)
    }

    const pool = new pg.Pool({ connectionString })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })

    try {
      const { found, redacted, invites } = await redactOrphanedEmailDeliveries(prisma, {
        apply: options.apply
      })
      console.log(`Deliveries of deleted accounts that still have content: ${found}`)
      console.log(`Invitations without an account${options.apply ? ' that stay' : ''}: ${invites}`)
      if (options.apply) console.log(chalk.green(`Redacted ${redacted} row(s).`))
      else console.log(chalk.yellow('Dry run. Run again with --apply to redact them.'))
    } catch (error: any) {
      console.error(chalk.red('Redaction failed:'), error?.code ?? error?.name)
      process.exitCode = 1
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

export default redactOrphanedCommand

import { Command } from 'commander'
import chalk from 'chalk'
import type { PrismaClient } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import { dispatchTask } from '../../server/utils/task-dispatcher'
import { EMAIL_TEMPLATE_REGISTRY } from '../../server/utils/email-template-registry'

const TEMPLATE = EMAIL_TEMPLATE_REGISTRY.ProductNews!
const CAMPAIGN = '2027-01'
const EVENT_KEY = `PRODUCT_NEWS_${CAMPAIGN}`
const KEY_PREFIX = `product-news:${CAMPAIGN}:`
/** The news goes to the accounts that existed when it was decided, not to later sign-ups. */
const SIGNED_UP_BEFORE = new Date('2026-12-31T15:51:00Z')

/** The provider closes accounts above 4% bounces, so this stops well before. */
const MAX_BOUNCE_RATE = 0.02
const MIN_BOUNCES_TO_STOP = 3
/** Leaves room for the other emails, which share the provider's limit per second. */
const SECONDS_BETWEEN_EMAILS = 3

type Db = Pick<PrismaClient, 'user' | 'emailSuppression' | 'emailDelivery'>

/** Everyone who may get the news and has no delivery of it yet, those most likely to want it first. */
export async function findProductNewsRecipients(db: Db) {
  const [users, suppressions, deliveries, delivered] = await Promise.all([
    db.user.findMany({
      where: {
        createdAt: { lt: SIGNED_UP_BEFORE },
        deactivatedAt: null,
        emailStatus: 'VALID',
        emailPreferences: {
          none: { channel: 'EMAIL', OR: [{ globalUnsubscribe: true }, { productUpdates: false }] }
        }
      },
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
        lastLoginAt: true,
        sessions: { select: { updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 1 },
        oauthTokens: {
          where: { app: { isOfficial: true }, lastUsedAt: { not: null } },
          select: { lastUsedAt: true },
          orderBy: { lastUsedAt: 'desc' },
          take: 1
        }
      }
    }),
    db.emailSuppression.findMany({ where: { active: true }, select: { email: true } }),
    db.emailDelivery.findMany({
      where: { idempotencyKey: { startsWith: KEY_PREFIX } },
      select: { userId: true }
    }),
    db.emailDelivery.findMany({
      where: { deliveredAt: { not: null }, userId: { not: null } },
      select: { userId: true },
      distinct: ['userId']
    })
  ])
  const suppressed = new Set(suppressions.map(({ email }) => email.toLowerCase()))
  const done = new Set(deliveries.map(({ userId }) => userId))
  const known = new Set(delivered.map(({ userId }) => userId))

  return users
    .filter(({ id, email }) => email && !suppressed.has(email.toLowerCase()) && !done.has(id))
    .map((user) => ({
      id: user.id,
      name: user.name,
      known: known.has(user.id),
      seenAt: Math.max(
        ...[
          user.createdAt,
          user.lastLoginAt,
          user.sessions[0]?.updatedAt,
          user.oauthTokens[0]?.lastUsedAt
        ].map((date) => date?.getTime() ?? 0)
      )
    }))
    .sort((a, b) => Number(b.known) - Number(a.known) || b.seenAt - a.seenAt)
}

export async function productNewsResult(db: Pick<PrismaClient, 'emailDelivery'>) {
  const where = { idempotencyKey: { startsWith: KEY_PREFIX } }
  const count = (extra: object) => db.emailDelivery.count({ where: { ...where, ...extra } })
  const [created, sent, delivered, opened, clicked, bounced, complained, unsubscribed, failed] =
    await Promise.all([
      count({}),
      count({ sentAt: { not: null } }),
      count({ deliveredAt: { not: null } }),
      count({ openedAt: { not: null } }),
      count({ clickedAt: { not: null } }),
      count({ bouncedAt: { not: null } }),
      count({ complainedAt: { not: null } }),
      count({ unsubscribedAt: { not: null } }),
      count({ status: 'FAILED' })
    ])
  return { created, sent, delivered, opened, clicked, bounced, complained, unsubscribed, failed }
}

/** Why no further batch may go out, or null. */
export function stopReason(result: { sent: number; bounced: number; complained: number }) {
  if (result.complained > 0) return `${result.complained} marked as spam`
  if (result.bounced >= MIN_BOUNCES_TO_STOP && result.bounced > result.sent * MAX_BOUNCE_RATE)
    return `${result.bounced} of ${result.sent} bounced`
  return null
}

function queue(user: { id: string; name: string | null }, idempotencyKey: string, delay = 0) {
  return dispatchTask(
    'send-email',
    {
      userId: user.id,
      templateKey: TEMPLATE.templateKey,
      eventKey: EVENT_KEY,
      audience: TEMPLATE.audience,
      subject: TEMPLATE.defaultSubject,
      idempotencyKey,
      props: { name: user.name || 'Athlete' }
    },
    { tags: [`user:${user.id}`], ...(delay && { delay: delay * 1000 }) }
  )
}

export default new Command('product-news')
  .description('Count, test or send the product news. Uses the database and queue of this server.')
  .option('--test-user <id>', 'Send one to this account; it still gets the real one')
  .option('--send', 'Send the next batch')
  .option('--limit <n>', 'Size of the batch')
  .action(async (options: { testUser?: string; send?: boolean; limit?: string }) => {
    if (options.testUser) {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: options.testUser },
        select: { id: true, name: true }
      })
      await queue(user, `product-news-test:${CAMPAIGN}:${user.id}:${Date.now()}`)
      console.log(chalk.green('Test queued.'))
      process.exit(0)
    }

    const result = await productNewsResult(prisma)
    const recipients = await findProductNewsRecipients(prisma)
    console.log(JSON.stringify(result))
    console.log(
      `Left: ${recipients.length}, of them never delivered to: ${recipients.filter((r) => !r.known).length}`
    )
    const reason = stopReason(result)
    if (reason) console.log(chalk.red(`Stopped: ${reason}`))
    if (!options.send) process.exit(0)

    const limit = Number(options.limit)
    if (!Number.isInteger(limit) || limit < 1) {
      console.error(chalk.red('--send needs --limit <n>.'))
      process.exit(1)
    }
    if (reason) process.exit(1)

    const batch = recipients.slice(0, limit)
    for (const [index, user] of batch.entries())
      await queue(user, KEY_PREFIX + user.id, index * SECONDS_BETWEEN_EMAILS)
    console.log(
      chalk.green(
        `Queued ${batch.length}; the last one goes out in about ${Math.ceil((batch.length * SECONDS_BETWEEN_EMAILS) / 60)} minutes.`
      )
    )
    process.exit(0)
  })

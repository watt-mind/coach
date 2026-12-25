import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import syncCommand from '../../cli/subscriptions/sync'
import { prisma } from '../../server/utils/db'
import { STRIPE_REFUNDED_STATUS } from '../../server/utils/provider-subscriptions'

const stripe = vi.hoisted(() => ({ list: vi.fn(), retrieve: vi.fn(), customer: vi.fn() }))
vi.mock('stripe', () => ({
  default: class {
    customers = { retrieve: stripe.customer }
    subscriptions = { list: stripe.list, retrieve: stripe.retrieve }
    products = { retrieve: vi.fn(async () => ({ id: 'prod_other', name: 'Other', metadata: {} })) }
    invoices = { list: vi.fn(async () => ({ data: [] })) }
  }
}))

const DAY = 86_400
const now = Math.floor(Date.now() / 1000)
const subscription = (id: string, status: string, product = 'prod_other') => ({
  id,
  status,
  customer: `cus_${id}`,
  created: now - 40 * DAY,
  cancel_at_period_end: false,
  metadata: {},
  items: {
    data: [
      {
        current_period_start: now - 10 * DAY,
        current_period_end: now + 20 * DAY,
        price: { id: `price_${product}`, product, recurring: { interval: 'month' } }
      }
    ]
  }
})
const missing = () => Object.assign(new Error('No such object'), { code: 'resource_missing' })

/** One athlete for each branch of the audit, by the id of the stored subscription. */
const found: Record<string, unknown[] | null> = {
  recorded_only_on_user: [subscription('recorded_only_on_user', 'active')],
  ended: [subscription('ended', 'canceled')],
  ended_with_unknown_live: [
    subscription('ended_with_unknown_live', 'canceled'),
    subscription('another_app', 'active')
  ],
  other_plan: [subscription('other_plan', 'active', 'prod_supporter')],
  refunded: [subscription('refunded', 'active', 'prod_pro')],
  sub_old_account: null,
  sub_old_running: null
}

const snapshot = async () =>
  JSON.stringify([
    await prisma.user.findMany({ orderBy: { id: 'asc' } }),
    await prisma.providerSubscription.findMany({ orderBy: { externalId: 'asc' } }),
    await prisma.auditLog.findMany({ orderBy: { id: 'asc' } })
  ])

async function sync(...args: string[]) {
  const app = globalThis.prismaGlobalV2
  const output: string[] = []
  const spies = (['log', 'warn', 'error', 'table'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
      output.push(
        parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')
      )
    })
  )
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  try {
    await syncCommand.parseAsync(args, { from: 'user' })
  } finally {
    globalThis.prismaGlobalV2 = app
    for (const spy of [...spies, stdout]) spy.mockRestore()
  }
  return output.join('\n')
}

/** The expected tier and status in the report, by email. */
async function syncedPlans(): Promise<Record<string, string[]>> {
  const line = (await sync()).split('\n').find((text) => text.startsWith('[{"Email"'))
  return Object.fromEntries(
    JSON.parse(line ?? '[]').map((row: Record<string, string>) => [
      row.Email,
      [row['Expected Tier'], row['Expected Status']]
    ])
  )
}

describe('subscriptions sync without --fix (CW-1283)', () => {
  beforeEach(async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test')
    vi.stubEnv('STRIPE_SUPPORTER_PRODUCT_ID', 'prod_supporter')
    vi.stubEnv('STRIPE_PRO_PRODUCT_ID', 'prod_pro')
    await prisma.user.deleteMany()
    for (const id of Object.keys(found)) {
      await prisma.user.create({
        data: {
          id,
          email: `${id}@example.test`,
          stripeCustomerId: `cus_${id}`,
          stripeSubscriptionId: id,
          subscriptionTier: 'PRO',
          subscriptionStatus: id === 'sub_old_running' ? 'CANCELED' : 'ACTIVE',
          subscriptionPeriodEnd: new Date((now + 5 * DAY) * 1000)
        }
      })
    }
    await prisma.providerSubscription.create({
      data: {
        userId: 'refunded',
        provider: 'STRIPE',
        externalId: 'refunded',
        productId: 'prod_pro',
        tier: 'PRO',
        status: 'REVOKED',
        rawStatus: STRIPE_REFUNDED_STATUS
      }
    })
    stripe.list.mockImplementation(async ({ customer }: { customer: string }) => {
      const data = found[customer.slice('cus_'.length)]
      if (!data) throw missing()
      return { data }
    })
    stripe.customer.mockRejectedValue(missing())
    stripe.retrieve.mockRejectedValue(missing())
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    await prisma.user.deleteMany()
    await prisma.$disconnect()
  })

  it('writes nothing and needs no write on any path', async () => {
    const before = await snapshot()

    const output = await sync()

    expect(output).toContain('Read-only')
    // A write that the database refused would show up as an error.
    expect(output).not.toContain('ERROR')
    expect(output).toContain('keeps its recorded tier PRO')
    expect(output).toContain('gives no plan')
    expect(output).toContain('paid for an unknown product')
    expect(output).toContain('Old Stripe account, kept (1)')
    expect(output).toContain('paid until the stored end date')
    expect(output).toContain('Discrepancies Found')
    expect(await snapshot()).toBe(before)
  })

  it('reports the tier and status that --fix then stores', async () => {
    const reported = await syncedPlans()
    expect(await sync()).toMatch(
      /--fix closes an ended subscription[^\n]*\(1\):\nended_with_unknown_live@example\.test\n/
    )
    reported['ended_with_unknown_live@example.test'] = ['FREE', 'NONE']

    await sync('--fix')

    for (const user of await prisma.user.findMany()) {
      expect([user.id, user.subscriptionTier, user.subscriptionStatus]).toEqual([
        user.id,
        ...(reported[user.email] ?? ['PRO', user.id === 'sub_old_running' ? 'CANCELED' : 'ACTIVE'])
      ])
    }
  })

  it('says when the Stripe key looks wrong and when users could not be checked', async () => {
    stripe.list.mockRejectedValue(missing())
    expect(await sync()).toContain('Stripe knows none of these customers')

    stripe.list.mockRejectedValue(new Error('Stripe is down'))
    const output = await sync()
    expect(output).toContain('7 user(s) could not be checked')
    expect(output).not.toContain('All users are in sync')
  })

  it('refuses a write that a later change might add', async () => {
    const before = await snapshot()
    stripe.customer.mockImplementation(async () => {
      await prisma.user.updateMany({ data: { subscriptionTier: 'FREE' } })
    })

    expect(await sync()).toMatch(/ERROR: [^]*read-only transaction/)
    expect(await snapshot()).toBe(before)
  })
})

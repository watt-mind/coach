import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createSubscriptionDb } from '../mocks/subscription-db'
import syncCommand from '../../../cli/subscriptions/sync'

const mocks = vi.hoisted(() => ({
  prisma: {} as any,
  customer: vi.fn(),
  list: vi.fn(),
  retrieve: vi.fn()
}))
vi.mock('stripe', () => ({
  default: class {
    customers = { retrieve: mocks.customer }
    subscriptions = { list: mocks.list, retrieve: mocks.retrieve }
  }
}))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      end = async () => {}
      query = async () => ({ rows: [{ transaction_read_only: 'on' }] })
    }
  }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('@prisma/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PrismaClient: function () {
    return mocks.prisma
  }
}))
vi.mock('../../../server/utils/db', () => ({ prisma: mocks.prisma }))
vi.mock('../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({}) }))

const db = createSubscriptionDb()
Object.assign(mocks.prisma, db.prisma, { $disconnect: async () => {} })
// The commands read users with their rows.
mocks.prisma.user.findMany = vi.fn(async () =>
  db.users.map((user) => ({
    ...user,
    providerSubscriptions: db.rows.filter((row) => row.userId === user.id)
  }))
)

const past = new Date(Date.now() - 40 * 86_400_000)
const user = {
  id: 'user_1',
  email: 'athlete@example.com',
  stripeCustomerId: 'cus_old',
  stripeSubscriptionId: 'sub_old',
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: past
}
const missing = async () => {
  throw Object.assign(new Error('No such object'), { code: 'resource_missing' })
}

let output: string[]
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('DATABASE_URL', 'postgresql://test')
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test')
  output = []
  for (const method of ['log', 'warn', 'table', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(
      (...args: unknown[]) => void output.push(args.join(' '))
    )
  }
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  db.seed(user)
  mocks.customer.mockImplementation(missing)
  mocks.list.mockImplementation(missing)
  mocks.retrieve.mockImplementation(missing)
})

describe('subscriptions sync', () => {
  const sync = async (fix: boolean) => {
    await syncCommand.parseAsync(fix ? ['--fix'] : [], { from: 'user' })
  }

  it.each([
    ['customer', missing],
    ['subscription', async () => ({ data: [] })]
  ])('lists and keeps the plan of an unknown %s', async (_name, list) => {
    mocks.list.mockImplementation(list)

    await sync(false)
    expect(db.users[0]).toMatchObject(user)
    expect(db.rows).toEqual([])

    for (let run = 0; run < 2; run++) {
      output = []
      await sync(true)
      expect(output.join('\n')).toMatch(/Old Stripe account, kept \(1\):[^]*\nuser_1\n/)
      expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
      expect(db.rows[0]).toMatchObject({ status: 'ACTIVE', entitlementEnd: null })
    }
  })

  it('marks nothing when Stripe knows none of several customers', async () => {
    db.users.push({ ...user, id: 'user_2', stripeCustomerId: 'c2', stripeSubscriptionId: 'sub_2' })

    await sync(true)

    expect(output.join('\n')).toContain('Stripe knows none of these customers')
    expect(db.rows).toEqual([])
  })

  it('still ends a subscription that ended in the current account', async () => {
    mocks.list.mockResolvedValue({ data: [{ id: 'sub_old', status: 'canceled', created: 1 }] })

    await sync(true)

    expect(output.join('\n')).not.toContain('Old Stripe account')
    expect(db.users[0]).toMatchObject({ subscriptionTier: 'FREE', subscriptionStatus: 'NONE' })
  })

  it('ends it next to a live subscription of another application, only with --fix', async () => {
    const item = { price: { id: 'price_other', product: 'prod_other' } }
    mocks.list.mockResolvedValue({
      data: [
        { id: 'sub_other', status: 'active', created: 2, items: { data: [item] } },
        { id: 'sub_old', status: 'canceled', created: 1 }
      ]
    })

    await sync(false)
    expect(db.users[0]).toMatchObject(user)

    await sync(true)
    expect(output.join('\n')).toContain('paid for an unknown product')
    expect(db.users[0]).toMatchObject({ subscriptionTier: 'FREE', stripeSubscriptionId: null })
  })

  it('does not call a customer deleted in the current account an old one', async () => {
    mocks.customer.mockResolvedValue({ id: 'cus_old', deleted: true })

    await sync(true)

    expect(output.join('\n')).toContain('ERROR: No such object')
    expect(output.join('\n')).not.toContain('Old Stripe account')
  })
})

describe('provider subscription backfill', () => {
  const known = { ...user, id: 'user_2', stripeCustomerId: 'cus_2', stripeSubscriptionId: 'sub_2' }
  const backfill = async () => {
    vi.resetModules()
    await import('../../../scripts/backfill-provider-subscriptions')
    await vi.waitFor(() => expect(output.join('\n')).toMatch(/kept|none of/))
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  it('keeps and lists a plan Stripe does not know', async () => {
    db.users.push({ ...known })
    mocks.retrieve.mockImplementation(async (id: string) =>
      id === 'sub_2' ? { id, status: 'active' } : missing()
    )

    await backfill()

    expect(output.slice(-2)).toEqual(['Old Stripe account, kept (1):', 'user_1'])
    expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionPeriodEnd: null })
    expect(db.rows.map((row) => row.rawStatus)).toEqual(['OLD_STRIPE_ACCOUNT_KEPT', 'ACTIVE'])
  })

  it('marks nothing when Stripe knows none of the plans', async () => {
    await backfill()

    expect(output.join('\n')).toContain('Stripe knows none of the 1 active plan(s)')
    expect(db.users[0]).toMatchObject(user)
    expect(db.rows[0]).toMatchObject({
      status: 'ACTIVE',
      rawStatus: 'ACTIVE',
      entitlementEnd: null
    })
  })

  it('keeps the plans without a Stripe key', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', '')
    vi.stubEnv('NUXT_STRIPE_SECRET_KEY', '')

    await backfill()

    expect(mocks.retrieve).not.toHaveBeenCalled()
    expect(db.rows[0]).toMatchObject({ status: 'ACTIVE', entitlementEnd: null })
  })
})

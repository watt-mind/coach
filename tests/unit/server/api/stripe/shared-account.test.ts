import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import { stripe } from '../../../../../server/utils/stripe'
import { auditLogRepository } from '../../../../../server/utils/repositories/auditLogRepository'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

const config = vi.hoisted(() => ({
  stripeWebhookSecret: 'whsec_test',
  stripeProMonthlyPriceId: 'price_pro',
  public: { stripeProMonthlyPriceId: 'price_pro' }
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('readRawBody', async () => '{}')
vi.stubGlobal('getHeader', () => 'signature')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user_1' } }))
}))
vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})
vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    customers: { retrieve: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn() },
    subscriptions: { list: vi.fn(), retrieve: vi.fn() },
    subscriptionSchedules: { list: vi.fn(async () => ({ data: [] })) },
    prices: { retrieve: vi.fn() },
    invoices: { retrieve: vi.fn(async () => ({ status: 'open' })) },
    billingPortal: { sessions: { create: vi.fn() } },
    checkout: { sessions: { list: vi.fn(), create: vi.fn(), expire: vi.fn() } },
    webhooks: { constructEvent: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../../server/utils/revenuecat', () => ({ trackStripeInRevenueCat: vi.fn() }))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const DAY = 86_400
const now = Math.floor(Date.now() / 1000)
const at = (seconds: number) => new Date(seconds * 1000)
const end = now + 20 * DAY
const PRO = 'prod_TzxE2GeR4Tvs0b'

const user = {
  id: 'user_1',
  email: 'athlete@example.com',
  stripeCustomerId: 'cus_1',
  stripeSubscriptionId: 'sub_1',
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: at(now + DAY),
  subscriptionStartedAt: at(now - 100 * DAY)
}
const free = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
const row = (overrides = {}) => ({
  provider: 'STRIPE',
  externalId: 'sub_1',
  productId: 'prod_retired',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: at(now + DAY),
  lastEventAt: at(now - DAY),
  ...overrides
})
const subscription = (id: string, product: string, overrides = {}) => ({
  id,
  customer: 'cus_1',
  status: 'active',
  created: now - 100 * DAY,
  livemode: true,
  cancel_at_period_end: false,
  items: {
    data: [
      { current_period_end: end, price: { id: `price_${id}`, product, nickname: 'Training Pro' } }
    ]
  },
  ...overrides
})

let customers: any[]
let subscriptions: any[]
let sessions: any[]

const load = async (name: string) => {
  const handlers: Record<string, () => Promise<any>> = {
    webhook: () => import('../../../../../server/api/stripe/webhook.post'),
    sync: () => import('../../../../../server/api/stripe/sync.post'),
    portal: () => import('../../../../../server/api/stripe/portal-session.post'),
    checkout: () => import('../../../../../server/api/stripe/checkout-session.post')
  }
  return (await handlers[name]!()).default
}
const deliver = async (type: string, object: any) => {
  vi.mocked(stripe.webhooks.constructEvent).mockReturnValue({
    id: 'evt_1',
    type: `customer.subscription.${type}`,
    created: now,
    data: { object }
  } as any)
  return (await load('webhook'))({} as any)
}
const sync = async () => (await load('sync'))({} as any)
const checkout = async () => (await load('checkout'))({ body: { priceId: 'price_pro' } } as any)
const portal = async () => (await load('portal'))({ body: {} } as any)

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('E2E_MODE', 'false')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  customers = [{ id: 'cus_1', created: 1 }]
  subscriptions = []
  sessions = []
  const retrieve = (items: () => any[]) =>
    (async (id: string) => {
      const found = items().find((item) => item.id === id)
      if (found) return found
      throw Object.assign(new Error('No such object'), {
        type: 'StripeInvalidRequestError',
        code: 'resource_missing'
      })
    }) as any
  vi.mocked(stripe.customers.retrieve).mockImplementation(retrieve(() => customers))
  vi.mocked(stripe.customers.list).mockImplementation((async () => ({ data: customers })) as any)
  vi.mocked(stripe.customers.create).mockResolvedValue({ id: 'cus_created' } as any)
  vi.mocked(stripe.subscriptions.retrieve).mockImplementation(retrieve(() => subscriptions))
  vi.mocked(stripe.subscriptions.list).mockImplementation((async ({ customer }: any) => ({
    data: subscriptions.filter((item) => item.customer === customer)
  })) as any)
  vi.mocked(stripe.checkout.sessions.list).mockImplementation((async () => ({
    data: sessions
  })) as any)
  vi.mocked(stripe.checkout.sessions.create).mockResolvedValue({ id: 'cs_new', url: 'u' } as any)
  vi.mocked(stripe.billingPortal.sessions.create).mockResolvedValue({ url: 'portal' } as any)
  db.seed(user, [row()])
})

describe('a recorded plan whose product is not configured', () => {
  const renewed = { subscriptionTier: 'PRO', subscriptionPeriodEnd: at(end) }

  it.each([
    ['with a row', [row()]],
    ['stored on the user only', []]
  ])('keeps its tier when it renews, %s', async (_name, rows) => {
    db.seed(user, rows)
    subscriptions = [subscription('sub_1', 'prod_retired')]

    await deliver('updated', subscriptions[0])
    expect(db.users[0]).toMatchObject(renewed)

    db.seed(user, rows)
    await expect(sync()).resolves.toMatchObject({ status: 'synced', tier: 'PRO' })
    expect(db.users[0]).toMatchObject(renewed)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("'prod_retired'"))
  })

  it('still ends when Stripe ends it', async () => {
    await deliver('deleted', subscription('sub_1', 'prod_retired', { status: 'canceled' }))

    expect(db.users[0]).toMatchObject(free)
  })
})

describe('a subscription with an unknown product that was never recorded', () => {
  const other = () => subscription('sub_other', 'prod_other', { created: now })

  it('gives no plan, whatever its name says', async () => {
    db.seed({ ...user, ...free, stripeSubscriptionId: null })
    subscriptions = [other()]

    await expect(deliver('created', other())).resolves.toEqual({ received: true })
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("'prod_other'"))
    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user_1',
        action: 'STRIPE_PRODUCT_MAPPING_FAILED',
        resourceId: 'sub_other'
      })
    )
    await expect(sync()).resolves.toEqual({ status: 'unknown_product' })

    expect(db.users[0]).toMatchObject(free)
    expect(db.rows).toEqual([])
  })

  it('does not take the place of our plan in a sync', async () => {
    subscriptions = [other(), subscription('sub_1', PRO)]

    await sync()

    expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', stripeSubscriptionId: 'sub_1' })
    expect(db.rows).toHaveLength(1)
  })

  it('leaves the stored plan alone when Stripe shows nothing else', async () => {
    subscriptions = [other()]

    await expect(sync()).resolves.toEqual({ status: 'unknown_product' })

    expect(db.users[0]).toMatchObject(user)
    expect(db.rows[0]!.status).toBe('ACTIVE')
  })

  it.each([
    ['with a row', [row()]],
    ['stored on the user only', []]
  ])('does not keep our plan going after Stripe ended it, %s', async (_name, rows) => {
    db.seed({ ...user, pendingSubscriptionTier: 'SUPPORTER' }, rows)
    subscriptions = [other(), subscription('sub_1', PRO, { status: 'canceled' })]

    await expect(sync()).resolves.toEqual({ status: 'unknown_product' })

    expect(db.users[0]).toMatchObject({
      ...free,
      stripeSubscriptionId: null,
      pendingSubscriptionTier: null
    })
    expect(db.rows).toEqual([expect.objectContaining({ externalId: 'sub_1', status: 'EXPIRED' })])
  })

  it('leaves a plan from the old Stripe account alone when an older one ended', async () => {
    db.seed({ ...user, stripeSubscriptionId: 'sub_old', subscriptionPeriodEnd: at(now - DAY) }, [
      row({ externalId: 'sub_old', entitlementEnd: at(now - DAY) }),
      row()
    ])
    subscriptions = [other(), subscription('sub_1', PRO, { status: 'canceled' })]

    await sync()

    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE',
      stripeSubscriptionId: 'sub_old'
    })
  })

  it('is applied by a sync once its product is configured', async () => {
    db.seed({ ...user, ...free, stripeSubscriptionId: null })
    subscriptions = [other()]
    await deliver('created', other())
    subscriptions = [subscription('sub_other', PRO)]

    await expect(sync()).resolves.toMatchObject({ status: 'synced', tier: 'PRO' })
  })

  it('changes and sends nothing when it ends', async () => {
    await expect(deliver('deleted', other())).resolves.toEqual({ received: true })

    expect(db.users[0]).toMatchObject(user)
    expect(db.rows).toHaveLength(1)
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each([
    ['invoice.payment_failed', { amount_due: 1500, attempt_count: 1 }],
    ['invoice.payment_succeeded', { amount_paid: 1500, billing_reason: 'subscription_cycle' }]
  ])('sends no email and logs for %s of another application', async (eventType, fields) => {
    subscriptions = [other()]
    vi.mocked(stripe.webhooks.constructEvent).mockReturnValue({
      id: 'evt_inv_other',
      type: eventType,
      created: now,
      data: {
        object: {
          id: 'in_other',
          customer: 'cus_1',
          currency: 'usd',
          parent: { subscription_details: { subscription: 'sub_other' } },
          ...fields
        }
      }
    } as any)

    await expect((await load('webhook'))({} as any)).resolves.toEqual({ received: true })
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('in_other'))
  })

  it.each([
    ['invoice.payment_failed', 'PaymentFailed', { amount_due: 1500, attempt_count: 1 }],
    [
      'invoice.payment_succeeded',
      'PaymentSucceeded',
      { amount_paid: 1500, billing_reason: 'subscription_cycle' }
    ]
  ])(
    'sends %s email when %s matches a Coach Watts subscription',
    async (eventType, templateKey, fields) => {
      vi.mocked(stripe.webhooks.constructEvent).mockReturnValue({
        id: 'evt_inv_cw',
        type: eventType,
        created: now,
        data: {
          object: {
            id: 'in_cw',
            customer: 'cus_1',
            currency: 'usd',
            parent: { subscription_details: { subscription: 'sub_1' } },
            ...fields
          }
        }
      } as any)

      await expect((await load('webhook'))({} as any)).resolves.toEqual({ received: true })
      expect(dispatchTask).toHaveBeenCalledWith(
        'send-email',
        expect.objectContaining({
          templateKey,
          props: expect.objectContaining({ tier: 'PRO' })
        })
      )
    }
  )

  it('keeps the current plan when a scheduled change names an unknown price', async () => {
    subscriptions = [subscription('sub_1', PRO)]
    vi.mocked(stripe.prices.retrieve).mockResolvedValue({ product: 'prod_other' } as any)
    vi.mocked(stripe.subscriptionSchedules.list).mockResolvedValueOnce({
      data: [
        {
          status: 'active',
          subscription: 'sub_1',
          phases: [{ start_date: now + DAY, items: [{ price: 'price_other' }] }]
        }
      ]
    } as any)

    await expect(sync()).resolves.toMatchObject({ status: 'synced', tier: 'PRO' })
    expect(db.users[0]!.pendingSubscriptionTier).toBeNull()
  })
})

describe('finding a customer by email', () => {
  beforeEach(() => {
    db.seed({ ...user, ...free, stripeCustomerId: null, stripeSubscriptionId: null })
  })

  it('prefers the customer with our plan over one of another application', async () => {
    customers = [
      { id: 'cus_other', created: 9 },
      { id: 'cus_1', created: 1 }
    ]
    subscriptions = [
      subscription('sub_other', 'prod_other', { customer: 'cus_other' }),
      subscription('sub_1', PRO)
    ]

    await expect(sync()).resolves.toMatchObject({ status: 'reattached_and_synced', tier: 'PRO' })

    expect(db.users[0]!.stripeCustomerId).toBe('cus_1')
  })

  it.each([
    ['a plan of another application', {}, 'prod_other'],
    ['the user id of another application', { userId: 'someone' }, null]
  ])('does not link or change a customer with %s', async (_name, metadata, product) => {
    customers = [{ id: 'cus_other', created: 9, metadata }]
    if (product) {
      subscriptions = [subscription('sub_other', product, { customer: 'cus_other' })]
    }

    await expect(sync()).resolves.toEqual({ status: 'no_customer_id' })
    expect(db.users[0]!.stripeCustomerId).toBeNull()

    await checkout()
    expect(db.users[0]!.stripeCustomerId).toBe('cus_created')
    expect(stripe.customers.update).not.toHaveBeenCalled()
  })
})

describe('checkout with a customer that another application uses too', () => {
  beforeEach(() => {
    db.seed({ ...user, ...free, stripeSubscriptionId: null })
  })

  it('is not blocked by the other plan and leaves its checkout open', async () => {
    subscriptions = [subscription('sub_other', 'prod_other')]
    sessions = [
      { id: 'cs_other', mode: 'subscription', status: 'open', metadata: {} },
      { id: 'cs_done', mode: 'subscription', status: 'complete', subscription: 'sub_other' }
    ]

    await expect(checkout()).resolves.toMatchObject({ sessionId: 'cs_new' })
    expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled()
  })

  it('is refused for a plan bought here, also when its product is not configured', async () => {
    subscriptions = [subscription('sub_1', 'prod_retired')]
    const metadata = { userId: 'user_1' }
    sessions = [
      { id: 'cs_1', mode: 'subscription', status: 'complete', subscription: 'sub_1', metadata }
    ]

    await expect(checkout()).rejects.toMatchObject({ statusCode: 409 })
  })

  it('refuses checkout with 503 when subscriptionsEnabled is false', async () => {
    ;(config.public as any).subscriptionsEnabled = false
    try {
      await expect(checkout()).rejects.toMatchObject({ statusCode: 503 })
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
    } finally {
      delete (config.public as any).subscriptionsEnabled
    }
  })
})

describe('lifetime access', () => {
  const lifetime = { ...user, subscriptionStatus: 'CONTRIBUTOR', stripeSubscriptionId: null }

  it('cannot start a checkout', async () => {
    db.seed({ ...lifetime, stripeCustomerId: null })

    await expect(checkout()).rejects.toMatchObject({
      statusCode: 409,
      data: { code: 'LIFETIME_ACCESS' }
    })
    expect(stripe.customers.create).not.toHaveBeenCalled()
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it.each([
    ['a running plan', [row()]],
    ['a refunded plan that still renews', [row({ status: 'REVOKED' })]]
  ])('can open the portal to end %s', async (_name, rows) => {
    db.seed(lifetime, rows)

    await expect(portal()).resolves.toEqual({ url: 'portal' })
  })

  it.each([
    ['no plan', []],
    ['an ended plan', [row({ status: 'EXPIRED' })]]
  ])('has nothing to manage with %s', async (_name, rows) => {
    db.seed(lifetime, rows)

    await expect(portal()).rejects.toMatchObject({ statusCode: 409 })
    expect(db.users[0]).toMatchObject(lifetime)
  })
})

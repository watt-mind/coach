import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import { stripe } from '../../../../../server/utils/stripe'
import { OLD_STRIPE_ACCOUNT_STATUS } from '../../../../../server/utils/provider-subscriptions'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

const config = vi.hoisted(() => ({
  stripeSecretKey: 'sk_test',
  stripeWebhookSecret: 'whsec_test',
  stripeProMonthlyPriceId: 'price_pro',
  stripeSupporterMonthlyPriceId: 'price_supporter',
  revenueCatWebhookAuthorization: 'secret',
  subscriptionSupporterProductIds: 'store_supporter',
  public: { stripeProMonthlyPriceId: 'price_pro', stripeSupporterMonthlyPriceId: 'price_supporter' }
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('readRawBody', async () => '{}')
vi.stubGlobal('getHeader', () => 'secret')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user_1' } }))
}))
vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  const user = { ...db.prisma.user, findFirst: vi.fn(async () => db.users[0]) }
  const subscriptionLifecycleEvent = {
    create: vi.fn(async () => ({ id: 'claim_1' })),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({}))
  }
  return { db, prisma: { ...db.prisma, user, subscriptionLifecycleEvent } }
})
vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    customers: { retrieve: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn() },
    subscriptions: { list: vi.fn(), retrieve: vi.fn(), update: vi.fn() },
    subscriptionSchedules: { list: vi.fn(async () => ({ data: [] })) },
    billingPortal: { sessions: { create: vi.fn(async () => ({ url: 'https://portal' })) } },
    checkout: { sessions: { list: vi.fn(async () => ({ data: [] })), create: vi.fn() } },
    webhooks: { constructEvent: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const DAY = 86_400_000
const past = new Date(Date.now() - 40 * DAY)
const future = new Date(Date.now() + 20 * DAY)
const user = {
  id: 'user_1',
  email: 'athlete@example.com',
  stripeCustomerId: 'cus_old',
  stripeSubscriptionId: 'sub_old',
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: past
}
const active = { subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' }
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE' }
const row = (overrides = {}) => ({
  provider: 'STRIPE',
  externalId: 'sub_old',
  productId: 'legacy:pro',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: past,
  lastEventAt: null,
  ...overrides
})
const kept = row({ rawStatus: OLD_STRIPE_ACCOUNT_STATUS, entitlementEnd: null })

const store = (entitlementEnd: Date, overrides = {}) =>
  row({
    provider: 'APPLE',
    externalId: 'apple_1',
    productId: 'store_pro',
    entitlementEnd,
    ...overrides
  })

const customer = (id: string, overrides = {}) => ({
  id,
  created: 1,
  email: user.email,
  metadata: {},
  ...overrides
})
const subscription = (id: string, status: string, overrides = {}) => ({
  id,
  status,
  customer: 'cus_new',
  created: 1780000000,
  livemode: true,
  cancel_at_period_end: false,
  items: {
    data: [
      {
        id: 'si_1',
        current_period_end: Math.floor(future.getTime() / 1000),
        price: { id: 'price_supporter', product: 'prod_1' }
      }
    ]
  },
  ...overrides
})

/** What the current Stripe account contains; any other id is unknown to it. */
function stripeHas(customers: any[] = [], subscriptions: any[] = []) {
  const retrieve = (items: any[]) => async (id: string) => {
    const found = items.find((item) => item.id === id)
    if (found) return found
    throw Object.assign(new Error(`No such object: '${id}'`), {
      type: 'StripeInvalidRequestError',
      code: 'resource_missing'
    })
  }
  vi.mocked(stripe.customers.retrieve).mockImplementation(retrieve(customers) as any)
  vi.mocked(stripe.customers.list).mockResolvedValue({ data: customers } as any)
  vi.mocked(stripe.customers.create).mockImplementation((async () => {
    customers.push(customer('cus_new'))
    return customers.at(-1)
  }) as any)
  vi.mocked(stripe.subscriptions.retrieve).mockImplementation(retrieve(subscriptions) as any)
  vi.mocked(stripe.subscriptions.list).mockImplementation((async ({ customer }: any) => ({
    data: subscriptions.filter((item) => item.customer === customer)
  })) as any)
}

const event = (body = {}) => ({ body }) as any
const portal = async () =>
  (await import('../../../../../server/api/stripe/portal-session.post')).default(event())
const sync = async () =>
  (await import('../../../../../server/api/stripe/sync.post')).default(event())
const changePlan = async () =>
  (await import('../../../../../server/api/stripe/change-plan.post')).default(
    event({ priceId: 'price_supporter' })
  )
const checkout = async () =>
  (await import('../../../../../server/api/stripe/checkout-session.post')).default(
    event({ priceId: 'price_supporter' })
  )
const billing = async () =>
  (await import('../../../../../server/api/stripe/subscription.get')).default(event())
async function webhook(type: string, object: any) {
  vi.mocked(stripe.webhooks.constructEvent).mockReturnValue({
    id: 'evt_1',
    type,
    created: Math.floor(Date.now() / 1000),
    data: { object }
  } as any)
  return (await import('../../../../../server/api/stripe/webhook.post')).default(event())
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('E2E_MODE', 'false')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.mocked(stripe.checkout.sessions.create).mockResolvedValue({ id: 'cs', url: 'u' } as any)
  stripeHas()
  db.seed(user)
})

describe('an active plan that Stripe does not know', () => {
  const states: [string, object, object[]][] = [
    ['without a row', {}, []],
    ['with a copied row whose end has passed', {}, [row()]],
    [
      'with a copied row whose end has not passed',
      { subscriptionPeriodEnd: future },
      [row({ entitlementEnd: future })]
    ],
    ['without a stored subscription', { stripeSubscriptionId: null }, []],
    ['without any Stripe id', { stripeCustomerId: null, stripeSubscriptionId: null }, []]
  ]

  it.each(states)('is kept by the portal, the sync and a second visit: %s', async (_n, u, rows) => {
    db.seed({ ...user, ...u }, rows)

    await expect(portal()).rejects.toMatchObject({
      statusCode: 409,
      data: { code: 'OLD_STRIPE_ACCOUNT' }
    })
    await expect(sync()).resolves.toEqual({ status: 'plan_kept' })
    await expect(sync()).resolves.toEqual({ status: 'plan_kept' })

    // Without an end date no job or recompute can end it.
    expect(db.users[0]).toMatchObject({ ...active, subscriptionPeriodEnd: null })
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0]).toMatchObject({
      status: 'ACTIVE',
      rawStatus: OLD_STRIPE_ACCOUNT_STATUS,
      entitlementEnd: null
    })
    await expect(billing()).resolves.toMatchObject({ oldStripeAccount: true, amount: null })
  })

  it('is kept when only the subscription is unknown', async () => {
    stripeHas([customer('cus_old')])

    await expect(sync()).resolves.toEqual({ status: 'plan_kept' })
    await expect(portal()).rejects.toMatchObject({ data: { code: 'OLD_STRIPE_ACCOUNT' } })

    expect(db.users[0]).toMatchObject({ ...active, stripeSubscriptionId: 'sub_old' })
  })

  it('is not linked to another customer with nothing to manage', async () => {
    stripeHas([customer('cus_other')])

    await expect(sync()).resolves.toEqual({ status: 'plan_kept' })

    expect(db.users[0]).toMatchObject({ ...active, stripeCustomerId: 'cus_old' })
  })

  it('gives way to a paid subscription found by email', async () => {
    stripeHas([customer('cus_new')], [subscription('sub_new', 'active')])

    await expect(sync()).resolves.toMatchObject({ status: 'reattached_and_synced' })

    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'SUPPORTER',
      stripeCustomerId: 'cus_new',
      stripeSubscriptionId: 'sub_new'
    })
  })

  it('stays next to an unpaid subscription found by email', async () => {
    stripeHas([customer('cus_new')], [subscription('sub_new', 'incomplete')])

    await sync()
    await sync()

    expect(db.users[0]).toMatchObject({ ...active, stripeSubscriptionId: 'sub_old' })
  })

  it('is replaced only once a new plan is paid', async () => {
    const customers: any[] = []
    const subscriptions: any[] = []
    stripeHas(customers, subscriptions)

    await expect(changePlan()).resolves.toEqual({ status: 'checkout_required' })
    await expect(checkout()).resolves.toMatchObject({ url: 'u' })
    expect(db.users[0]).toMatchObject({ ...active, stripeCustomerId: 'cus_new' })

    // Checkout left without paying.
    await expect(sync()).resolves.toEqual({ status: 'plan_kept' })
    await expect(portal()).rejects.toMatchObject({ data: { code: 'OLD_STRIPE_ACCOUNT' } })

    const unpaid = subscription('sub_new', 'incomplete')
    subscriptions.push(unpaid)
    await webhook('customer.subscription.created', unpaid)
    await sync()
    expect(db.users[0]).toMatchObject({ ...active, stripeSubscriptionId: 'sub_old' })

    const paid = subscription('sub_new', 'active')
    subscriptions.splice(0, 1, paid)
    await webhook('customer.subscription.updated', paid)
    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'SUPPORTER',
      stripeSubscriptionId: 'sub_new'
    })
    await expect(billing()).resolves.toMatchObject({ oldStripeAccount: false })

    // The kept plan does not come back.
    await webhook('customer.subscription.deleted', subscription('sub_new', 'canceled'))
    expect(db.users[0]).toMatchObject(none)
  })

  it('survives an abandoned purchase that ended', async () => {
    db.seed({ ...user, stripeCustomerId: 'cus_new' }, [kept])
    const ended = subscription('sub_new', 'incomplete_expired')
    stripeHas([customer('cus_new')], [ended])

    await webhook('customer.subscription.deleted', ended)
    await sync()

    expect(db.users[0]).toMatchObject({ ...active, stripeSubscriptionId: 'sub_old' })
  })

  it('survives the deletion of the customer that a checkout created', async () => {
    db.seed({ ...user, stripeCustomerId: 'cus_new' }, [kept])
    stripeHas([customer('cus_new', { deleted: true })])
    vi.mocked(stripe.customers.list).mockResolvedValue({ data: [] } as any)

    await expect(sync()).resolves.toEqual({ status: 'plan_kept' })

    expect(db.users[0]).toMatchObject({ ...active, stripeSubscriptionId: 'sub_old' })
  })

  it.each([
    ['without a row', []],
    ['with a copied row', [row()]],
    ['with a copied row without an end', [row({ entitlementEnd: null })]]
  ])('is kept next to an earlier store plan of the same tier, %s', async (_name, rows) => {
    const ended = store(new Date(past.getTime() - 90 * DAY), { status: 'EXPIRED' })
    db.seed(user, [ended, ...rows])

    await sync()
    await sync()

    expect(db.users[0]).toMatchObject(active)
  })

  it('is not dropped by a store purchase and its end', async () => {
    const deliver = async (id: string, type: string) =>
      (await import('../../../../../server/api/webhooks/revenuecat.post')).default(
        event({
          event: {
            id,
            type,
            event_timestamp_ms: Date.now(),
            app_user_id: 'user_1',
            store: 'APP_STORE',
            product_id: 'store_supporter',
            expiration_at_ms: future.getTime()
          }
        })
      )

    await deliver('evt_1', 'INITIAL_PURCHASE')
    expect(db.users[0]).toMatchObject(active)
    await deliver('evt_2', 'EXPIRATION')
    expect(db.users[0]).toMatchObject(active)
  })

  it('is not dropped by a store webhook when the user has no Stripe ids', async () => {
    db.seed({ ...user, stripeCustomerId: null, stripeSubscriptionId: null }, [])
    const deliver = async (id: string, type: string) =>
      (await import('../../../../../server/api/webhooks/revenuecat.post')).default(
        event({
          event: {
            id,
            type,
            event_timestamp_ms: Date.now(),
            app_user_id: 'user_1',
            store: 'APP_STORE',
            product_id: 'store_supporter',
            expiration_at_ms: future.getTime()
          }
        })
      )

    await deliver('evt_no_stripe_1', 'INITIAL_PURCHASE')
    expect(db.users[0]).toMatchObject(active)
    expect(
      db.rows.some(
        (item) =>
          item.provider === 'STRIPE' &&
          item.externalId === 'sub_old_account_user_1' &&
          item.rawStatus === OLD_STRIPE_ACCOUNT_STATUS
      )
    ).toBe(true)

    await deliver('evt_no_stripe_2', 'EXPIRATION')
    expect(db.users[0]).toMatchObject(active)
  })

  it('does not keep a canceled plan without Stripe ids whose period end is in the past', async () => {
    db.seed(
      {
        ...user,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        subscriptionStatus: 'CANCELED',
        subscriptionPeriodEnd: past
      },
      []
    )
    const deliver = async (id: string, type: string) =>
      (await import('../../../../../server/api/webhooks/revenuecat.post')).default(
        event({
          event: {
            id,
            type,
            event_timestamp_ms: Date.now(),
            app_user_id: 'user_1',
            store: 'APP_STORE',
            product_id: 'store_supporter',
            expiration_at_ms: future.getTime()
          }
        })
      )

    await deliver('evt_past_1', 'INITIAL_PURCHASE')
    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'SUPPORTER',
      subscriptionStatus: 'ACTIVE'
    })
    expect(db.rows.some((item) => item.rawStatus === OLD_STRIPE_ACCOUNT_STATUS)).toBe(false)
  })
})

describe('a wrong Stripe key', () => {
  it.each([
    ['active', active],
    ['canceled', none]
  ])('is repaired once Stripe knows the %s subscription again', async (status, expected) => {
    await sync()
    expect(db.users[0]).toMatchObject(active)

    stripeHas(
      [customer('cus_old')],
      [
        subscription('sub_old', status, {
          customer: 'cus_old',
          items: {
            data: [{ current_period_end: future.getTime() / 1000, price: { id: 'price_pro' } }]
          }
        })
      ]
    )
    await sync()

    expect(db.users[0]).toMatchObject(expected)
    expect(db.rows[0]!.rawStatus).not.toBe(OLD_STRIPE_ACCOUNT_STATUS)
  })

  it('does not keep a plan whose customer was deleted before the key was corrected', async () => {
    await sync()
    expect(db.users[0]).toMatchObject(active)

    stripeHas(
      [customer('cus_old', { deleted: true })],
      [subscription('sub_old', 'canceled', { customer: 'cus_old' })]
    )
    vi.mocked(stripe.customers.list).mockResolvedValue({ data: [] } as any)
    await sync()

    expect(db.users[0]).toMatchObject(none)
  })

  it('changes nothing on any other Stripe error', async () => {
    const error = Object.assign(new Error('Bad request'), { type: 'StripeInvalidRequestError' })
    vi.mocked(stripe.customers.retrieve).mockRejectedValue(error)
    vi.mocked(stripe.subscriptions.retrieve).mockRejectedValue(error)

    await expect(portal()).rejects.toBe(error)
    await expect(sync()).rejects.toBe(error)
    await expect(changePlan()).rejects.toBe(error)

    expect(db.users[0]).toMatchObject(user)
    expect(db.rows).toEqual([])
  })
})

describe('a plan that is over', () => {
  it.each([
    ['canceled', 'CANCELED'],
    ['past due', 'PAST_DUE']
  ])('is not brought back when %s with a passed end', async (_name, subscriptionStatus) => {
    db.seed({ ...user, subscriptionStatus })

    await expect(sync()).resolves.toEqual({ status: 'no_customer_id' })

    expect(db.users[0]).toMatchObject(none)
  })

  it.each([
    ['without a row', []],
    ['with a row', [row({ status: 'CANCELED', entitlementEnd: future })]]
  ])('runs until its stored end after a cancellation, %s', async (_name, rows) => {
    const canceled = { subscriptionStatus: 'CANCELED', subscriptionPeriodEnd: future }
    db.seed({ ...user, ...canceled }, rows)

    await expect(sync()).resolves.toEqual({ status: 'plan_kept' })
    await expect(portal()).rejects.toMatchObject({ statusCode: 409, data: undefined })
    await changePlan()

    expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', ...canceled })
    expect(db.rows[0]).toMatchObject({ status: 'CANCELED', entitlementEnd: future })
  })

  it.each([
    ['no Stripe id', { stripeCustomerId: null, stripeSubscriptionId: null }, [store(past)]],
    ['a Stripe customer', {}, [store(past)]],
    ['a copied row', {}, [store(new Date(past.getTime() - DAY)), row()]],
    ['a copied row of an ended one', {}, [store(past, { status: 'EXPIRED' }), row()]]
  ])(
    'is not kept for an app store plan whose end was not reported yet, %s',
    async (_n, u, rows) => {
      db.seed({ ...user, ...u }, rows)

      await sync()

      expect(db.rows.some((item) => item.rawStatus === OLD_STRIPE_ACCOUNT_STATUS)).toBe(false)
      expect(db.rows.some((item) => item.entitlementEnd === null && item.status === 'ACTIVE')).toBe(
        false
      )
    }
  )

  it('ends with a customer deleted in the current account', async () => {
    stripeHas([customer('cus_old', { deleted: true })])

    await expect(sync()).resolves.toEqual({ status: 'no_customer_id' })

    expect(db.users[0]).toMatchObject(none)
  })

  it('ends with a subscription that ended in the current account', async () => {
    stripeHas([customer('cus_new')], [subscription('sub_old', 'canceled')])

    await sync()

    expect(db.users[0]).toMatchObject(none)
  })
})

it('links the customer of a known subscription when the stored customer is unknown', async () => {
  stripeHas(
    [customer('cus_new', { email: 'other@example.com' })],
    [subscription('sub_old', 'active')]
  )

  await sync()

  expect(db.users[0]).toMatchObject({
    stripeCustomerId: 'cus_new',
    stripeSubscriptionId: 'sub_old'
  })
  expect(stripe.customers.list).not.toHaveBeenCalled()
})

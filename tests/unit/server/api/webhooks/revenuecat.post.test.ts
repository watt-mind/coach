import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import { auditLogRepository } from '../../../../../server/utils/repositories/auditLogRepository'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getHeader', () => 'secret')
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({
    revenueCatWebhookAuthorization: 'secret',
    revenueCatSecretApiKey: 'rc_key',
    subscriptionProProductIds: 'pro',
    subscriptionSupporterProductIds: 'supporter:monthly'
  })
}))
vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  const lifecycle = {
    create: vi.fn(async () => ({ id: 'claim_1' })),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({}))
  }
  const user = { ...db.prisma.user, findFirst: vi.fn(async () => db.users[0]) }
  return { db, prisma: { ...db.prisma, user, subscriptionLifecycleEvent: lifecycle } }
})
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }
const { prisma } = dbModule as any

const DAY = 86_400_000
const now = Date.now()
const future = new Date(now + 30 * DAY)
const paid = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
const row = (overrides = {}) => ({
  userId: 'user_1',
  provider: 'APPLE',
  externalId: 'user_1:APPLE:retired',
  productId: 'retired',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: future,
  lastEventAt: new Date(now - DAY),
  ...overrides
})
const stripeRow = (overrides = {}) => row({ provider: 'STRIPE', externalId: 'sub_1', ...overrides })

const refund = { type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT' }
const stripeEvent = { store: 'STRIPE', original_transaction_id: 'sub_1' }

const deliver = async (event: Record<string, unknown>) => {
  const handler = (await import('../../../../../server/api/webhooks/revenuecat.post')).default
  return handler({
    body: {
      event: {
        id: 'evt_1',
        event_timestamp_ms: now,
        app_user_id: 'user_1',
        store: 'APP_STORE',
        product_id: 'retired',
        expiration_at_ms: future.getTime(),
        ...event
      }
    }
  } as any)
}

describe('RevenueCat events for a product without a mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.seed({ id: 'user_1', ...paid }, [row()])
  })

  it.each([
    ['store', row(), refund],
    ['Stripe', stripeRow(), { ...refund, ...stripeEvent }]
  ])('ends a refunded %s plan that is already recorded', async (_name, stored, event) => {
    db.seed({ id: 'user_1', ...paid }, [stored])

    await expect(deliver(event)).resolves.toEqual({ received: true, stale: false })

    expect(db.users[0]).toMatchObject(none)
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0]).toMatchObject({ status: 'REVOKED', tier: 'PRO' })
    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'REVENUECAT_PRODUCT_MAPPING_FAILED' })
    )
  })

  it.each([
    ['a renewal', { type: 'RENEWAL' }],
    ['a cancellation', { type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE' }]
  ])('keeps access and stays retryable after %s', async (_name, event) => {
    await expect(deliver(event)).rejects.toMatchObject({ statusCode: 422 })

    expect(db.users[0]).toMatchObject(paid)
    expect(db.rows[0]!.status).toBe('ACTIVE')
    expect(prisma.subscriptionLifecycleEvent.delete).toHaveBeenCalled()
  })

  it.each([
    ['nobody', []],
    ['another user', [stripeRow({ userId: 'user_2' })]]
  ])('rejects a refund of a plan recorded for %s', async (_name, rows) => {
    db.seed({ id: 'user_1', ...none }, rows)

    for (const event of [refund, { ...refund, ...stripeEvent }]) {
      await expect(deliver(event)).rejects.toMatchObject({ statusCode: 422 })
    }

    expect(db.rows).toEqual(rows)
  })

  it('does not undo a newer event', async () => {
    db.seed({ id: 'user_1', ...paid }, [row({ lastEventAt: new Date(now + 1000) })])

    await expect(deliver(refund)).resolves.toEqual({ received: true, stale: true })

    expect(db.users[0]).toMatchObject(paid)
  })
})

describe('a failed store renewal', () => {
  const ended = new Date(now - 60_000)
  const graceEnd = new Date(now + 16 * DAY)
  const billingIssue = {
    type: 'BILLING_ISSUE',
    product_id: 'pro',
    expiration_at_ms: ended.getTime(),
    grace_period_expiration_at_ms: graceEnd.getTime()
  }
  const stored = row({ externalId: 'user_1:APPLE:pro', productId: 'pro', entitlementEnd: ended })
  const inGrace = { ...paid, subscriptionStatus: 'PAST_DUE', subscriptionPeriodEnd: graceEnd }

  beforeEach(() => {
    vi.clearAllMocks()
    db.seed({ id: 'user_1', ...paid, subscriptionPeriodEnd: ended }, [stored])
  })

  it('keeps access until the grace period ends', async () => {
    await deliver(billingIssue)

    expect(db.rows[0]!.status).toBe('GRACE_PERIOD')
    expect(db.users[0]).toMatchObject(inGrace)
  })

  it('keeps access without a grace period only while the period is paid', async () => {
    await deliver({ ...billingIssue, grace_period_expiration_at_ms: null })

    expect(db.rows[0]!.status).toBe('BILLING_RETRY')
    expect(db.users[0]).toMatchObject(none)
  })

  it.each(['BILLING_ERROR', 'UNSUBSCRIBE'])(
    'keeps the grace period after the cancellation %s',
    async (cancel_reason) => {
      await deliver(billingIssue)
      await deliver({
        ...billingIssue,
        type: 'CANCELLATION',
        cancel_reason,
        grace_period_expiration_at_ms: undefined
      })

      expect(db.rows[0]).toMatchObject({ status: 'GRACE_PERIOD', autoRenew: false })
      expect(db.users[0]).toMatchObject(inGrace)
    }
  )

  it.each([
    [{ type: 'EXPIRATION' }],
    [{ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT' }]
  ])('ends the grace period after %o', async (event) => {
    await deliver(billingIssue)
    await deliver({ ...billingIssue, grace_period_expiration_at_ms: undefined, ...event })

    expect(db.users[0]).toMatchObject(none)
  })
})

describe('a Google plan named with and without its base plan', () => {
  const google = { store: 'PLAY_STORE', product_id: 'pro:monthly' }
  const googleRow = (overrides = {}) =>
    row({
      provider: 'GOOGLE',
      externalId: 'user_1:GOOGLE:pro',
      productId: 'pro:monthly',
      ...overrides
    })

  beforeEach(() => vi.clearAllMocks())

  it('ends in the one row that a reconcile stored', async () => {
    db.seed({ id: 'user_1', ...paid }, [googleRow({ productId: 'pro' })])

    await deliver({ ...google, type: 'EXPIRATION' })

    expect(db.rows).toHaveLength(1)
    expect(db.users[0]).toMatchObject(none)
  })

  it('closes a row stored earlier under the longer name', async () => {
    db.seed({ id: 'user_1', ...paid }, [googleRow({ externalId: 'user_1:GOOGLE:pro:monthly' })])

    await deliver({ ...google, type: 'RENEWAL' })
    expect(db.rows.map((r) => [r.externalId, r.status])).toEqual([
      ['user_1:GOOGLE:pro:monthly', 'EXPIRED'],
      ['user_1:GOOGLE:pro', 'ACTIVE']
    ])
    expect(db.users[0]).toMatchObject(paid)

    await deliver({ ...google, type: 'EXPIRATION' })
    expect(db.users[0]).toMatchObject(none)
  })

  it('is not ended by an older event', async () => {
    const lastEventAt = new Date(now + 1000)
    db.seed({ id: 'user_1', ...paid }, [
      googleRow({ externalId: 'user_1:GOOGLE:pro:monthly', lastEventAt })
    ])

    await expect(deliver({ ...google, type: 'EXPIRATION' })).resolves.toMatchObject({ stale: true })
    expect(db.users[0]).toMatchObject(paid)
  })

  it('is not ended by the end of the base plan it replaced', async () => {
    db.seed({ id: 'user_1', ...paid }, [googleRow({ productId: 'pro:yearly' })])

    await expect(deliver({ ...google, type: 'EXPIRATION' })).resolves.toMatchObject({ stale: true })
    expect(db.users[0]).toMatchObject(paid)
  })

  it('gets the tier of the product, whichever name is configured', async () => {
    db.seed({ id: 'user_1', ...none })
    await deliver({ ...google, type: 'INITIAL_PURCHASE', product_id: 'supporter:yearly' })

    expect(db.rows[0]).toMatchObject({ externalId: 'user_1:GOOGLE:supporter', tier: 'SUPPORTER' })
  })

  it('is refunded in a row under the longer name without a mapping', async () => {
    const externalId = 'user_1:GOOGLE:retired:monthly'
    db.seed({ id: 'user_1', ...paid }, [googleRow({ externalId, productId: 'retired:monthly' })])

    await deliver({ ...google, ...refund, product_id: 'retired:monthly' })
    expect(db.users[0]).toMatchObject(none)
  })
})

describe('a change to another store plan', () => {
  const oldEnd = new Date(now + 5 * DAY)
  const at = (minutes: number) => now + minutes * 60_000
  const stores = [
    [
      'Google',
      { store: 'PLAY_STORE', provider: 'GOOGLE', id: 'user_1:GOOGLE:pro' },
      { from: 'pro:monthly', to: 'pro:yearly', purchase: 'INITIAL_PURCHASE' }
    ],
    [
      'Apple',
      { store: 'APP_STORE', provider: 'APPLE', id: 'user_1:APPLE:supporter:monthly' },
      { from: 'supporter:monthly', to: 'pro', purchase: 'RENEWAL' }
    ]
  ] as const

  describe.each(stores)('at %s', (_name, { store, provider, id }, { from, to, purchase }) => {
    const change = (minutes: number) =>
      deliver({
        store,
        type: 'PRODUCT_CHANGE',
        product_id: from,
        new_product_id: to,
        expiration_at_ms: oldEnd.getTime(),
        event_timestamp_ms: at(minutes)
      })
    const buy = (minutes: number) =>
      deliver({ store, type: purchase, product_id: to, event_timestamp_ms: at(minutes) })
    const endOld = (minutes: number) =>
      deliver({
        store,
        type: 'EXPIRATION',
        product_id: from,
        expiration_at_ms: now,
        event_timestamp_ms: at(minutes)
      })
    const stored = () =>
      row({
        provider,
        externalId: id,
        productId: from,
        tier: from.startsWith('pro') ? 'PRO' : 'SUPPORTER',
        entitlementEnd: oldEnd
      })

    beforeEach(() => {
      vi.clearAllMocks()
      const current = stored()
      db.seed(
        { id: 'user_1', ...paid, subscriptionTier: current.tier, subscriptionPeriodEnd: oldEnd },
        [current]
      )
    })

    it('is only recorded', async () => {
      await expect(change(1)).resolves.toEqual({ received: true })

      expect(db.rows).toEqual([stored()])
      expect(prisma.subscriptionLifecycleEvent.update).toHaveBeenCalledWith({
        where: { id: 'claim_1' },
        data: { userId: 'user_1', provider }
      })
      expect(auditLogRepository.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'REVENUECAT_WEBHOOK_PRODUCT_CHANGE' })
      )
    })

    it.each([
      ['before', [change, buy]],
      ['after', [buy, change]]
    ])('keeps the new plan when reported %s its purchase', async (_order, events) => {
      for (const [index, event] of events.entries()) await event(index + 1)
      expect(db.users[0]).toMatchObject(paid)

      await endOld(3)
      expect(db.users[0]).toMatchObject(paid)
      expect(db.rows.filter((r) => r.status === 'ACTIVE')).toMatchObject([
        { productId: to, entitlementEnd: future }
      ])
    })

    it('does not bring back a plan that ended', async () => {
      await endOld(1)
      await change(2)

      expect(db.users[0]).toMatchObject(none)
    })
  })
})

describe('a late event about another Google base plan', () => {
  const soon = new Date(now + 5 * DAY)
  const at = (minutes: number) => ({ event_timestamp_ms: now - 60 * 60_000 + minutes * 60_000 })
  const google = { store: 'PLAY_STORE', entitlement_ids: ['pro'] }
  const endMonthly = {
    ...google,
    ...at(2),
    id: 'evt_end',
    type: 'EXPIRATION',
    product_id: 'pro:monthly',
    expiration_at_ms: now - 60_000
  }
  const cancelMonthly = {
    ...endMonthly,
    type: 'CANCELLATION',
    cancel_reason: 'UNSUBSCRIBE',
    expiration_at_ms: soon.getTime()
  }
  const buyYearly = {
    ...google,
    ...at(1),
    id: 'evt_buy',
    type: 'INITIAL_PURCHASE',
    product_id: 'pro:yearly'
  }
  const fetchSubscriber = vi.fn()
  const listed = (plan: string, end: Date, overrides = {}) => ({
    request_date: new Date(now).toISOString(),
    subscriber: {
      entitlements: { pro: { product_identifier: 'pro' } },
      subscriptions: {
        pro: {
          store: 'play_store',
          product_plan_identifier: plan,
          expires_date: end.toISOString(),
          ...overrides
        }
      }
    }
  })
  const monthlyRow = (overrides = {}) =>
    row({
      provider: 'GOOGLE',
      externalId: 'user_1:GOOGLE:pro',
      productId: 'pro:monthly',
      entitlementEnd: soon,
      ...overrides
    })

  beforeEach(() => {
    vi.clearAllMocks()
    fetchSubscriber.mockReset().mockResolvedValue(listed('yearly', future))
    vi.stubGlobal('$fetch', fetchSubscriber)
    db.seed({ id: 'user_1', ...paid, subscriptionPeriodEnd: soon }, [monthlyRow()])
  })

  it.each([
    ['purchase after the end', endMonthly, 'INITIAL_PURCHASE'],
    ['deferred renewal after the end', endMonthly, 'RENEWAL'],
    ['purchase after the cancellation', cancelMonthly, 'INITIAL_PURCHASE'],
    ['deferred renewal after the cancellation', cancelMonthly, 'RENEWAL']
  ])('stores the new plan for a %s of the old one', async (_name, old, type) => {
    await deliver(old)
    expect(fetchSubscriber).not.toHaveBeenCalled()

    await expect(deliver({ ...buyYearly, type })).resolves.toEqual({
      received: true,
      reconciled: true
    })

    expect(fetchSubscriber).toHaveBeenCalledTimes(1)
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0]).toMatchObject({
      productId: 'pro:yearly',
      status: 'ACTIVE',
      entitlementEnd: future
    })
    expect(db.users[0]).toMatchObject(paid)
    expect(auditLogRepository.log).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: `REVENUECAT_WEBHOOK_${type}` })
    )
  })

  it('stores the new plan when the old one was canceled during its grace period', async () => {
    db.seed({ id: 'user_1', ...paid, subscriptionPeriodEnd: soon }, [
      monthlyRow({ status: 'GRACE_PERIOD' })
    ])
    await deliver(cancelMonthly)
    expect(db.rows[0]).toMatchObject({ productId: 'pro:monthly', status: 'GRACE_PERIOD' })

    await deliver(buyYearly)

    expect(db.rows[0]).toMatchObject({ productId: 'pro:yearly', status: 'ACTIVE' })
  })

  it.each([
    ['ended', { type: 'EXPIRATION', expiration_at_ms: now - 60_000 }, new Date(now - 60_000), none],
    [
      'was canceled',
      { type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE' },
      future,
      { ...paid, subscriptionStatus: 'CANCELED' }
    ]
  ])(
    'does not bring back the replaced plan when the new one %s',
    async (_name, event, end, expected) => {
      db.seed({ id: 'user_1', ...paid }, [monthlyRow({ productId: 'pro:yearly' })])
      await deliver({ ...buyYearly, ...at(2), id: 'evt_over', ...event })
      fetchSubscriber.mockResolvedValue(
        listed('yearly', end, { unsubscribe_detected_at: new Date(now).toISOString() })
      )

      await deliver({
        ...google,
        ...at(1),
        type: 'RENEWAL',
        product_id: 'pro:monthly',
        expiration_at_ms: soon.getTime()
      })

      expect(fetchSubscriber).toHaveBeenCalledTimes(1)
      expect(db.rows[0]!.productId).toBe('pro:yearly')
      expect(db.users[0]).toMatchObject(expected)
    }
  )

  it.each([
    ['cannot be reached', () => fetchSubscriber.mockRejectedValueOnce(new Error('unavailable'))],
    [
      'does not list the product',
      () => fetchSubscriber.mockResolvedValueOnce({ ...listed('yearly', future), subscriber: {} })
    ]
  ])('is delivered again when RevenueCat %s', async (_name, fail) => {
    await deliver(endMonthly)
    fail()

    await expect(deliver(buyYearly)).rejects.toThrow()
    expect(prisma.subscriptionLifecycleEvent.delete).toHaveBeenCalledTimes(1)
    expect(db.rows[0]).toMatchObject({ productId: 'pro:monthly', status: 'EXPIRED' })

    await deliver(buyYearly)
    expect(db.users[0]).toMatchObject(paid)
  })

  it.each([
    ['of the same plan', monthlyRow({ status: 'EXPIRED' }), { product_id: 'pro:monthly' }],
    ['after a refund', monthlyRow({ status: 'REVOKED' }), {}],
    ['while the newer plan is active', monthlyRow(), {}],
    [
      'whose own period is over',
      monthlyRow({ status: 'EXPIRED' }),
      { expiration_at_ms: now - 60_000 }
    ]
  ])('stays stale without asking RevenueCat %s', async (_name, stored, event) => {
    db.seed({ id: 'user_1', ...none }, [{ ...stored, lastEventAt: new Date(now) }])

    await expect(deliver({ ...buyYearly, ...event })).resolves.toEqual({
      received: true,
      stale: true
    })
    expect(fetchSubscriber).not.toHaveBeenCalled()
    expect(db.rows[0]!.status).toBe(stored.status)
  })
})

describe('RevenueCat user candidate resolution', () => {
  beforeEach(() => vi.clearAllMocks())

  it('prefers app_user_id over original_app_user_id regardless of database row order', async () => {
    db.seed({ id: 'user_prior', ...none })
    db.users.push({ id: 'user_current', ...none })

    await expect(
      deliver({
        type: 'INITIAL_PURCHASE',
        app_user_id: 'user_current',
        original_app_user_id: 'user_prior',
        product_id: 'pro'
      })
    ).resolves.toEqual({ received: true, stale: false })

    expect(db.users.find((u) => u.id === 'user_current')).toMatchObject({
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE'
    })
    expect(db.users.find((u) => u.id === 'user_prior')).toMatchObject(none)
  })
})

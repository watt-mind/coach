import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import { stripe } from '../../../../../server/utils/stripe'
import { getServerSession } from '../../../../../server/utils/session'
import { trackStripeInRevenueCat } from '../../../../../server/utils/revenuecat'
import { resolveSubscriptionTier } from '../../../../../server/utils/subscription-tier'
import { ensureStripeCustomerForUser } from '../../../../../server/utils/stripe-customer'
import {
  hasOtherPaidStripeSubscription,
  keepEarlierStripeAccountPlan,
  previewStripeSubscription,
  recordStripeSubscription,
  toStripeProviderState
} from '../../../../../server/utils/stripe-subscription-sync'
import {
  ensureLegacyStripeSubscription,
  upsertProviderSubscription
} from '../../../../../server/utils/provider-subscriptions'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({}) }))

vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))

vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})

vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    subscriptions: { list: vi.fn(), retrieve: vi.fn() },
    subscriptionSchedules: { list: vi.fn() }
  }
}))

vi.mock('../../../../../server/utils/revenuecat', () => ({ trackStripeInRevenueCat: vi.fn() }))

vi.mock('../../../../../server/utils/subscription-tier', () => ({
  getPriceProductId: vi.fn(() => 'prod_1'),
  resolveSubscriptionTier: vi.fn()
}))

vi.mock('../../../../../server/utils/stripe-customer', () => ({
  ensureStripeCustomerForUser: vi.fn()
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const DAY = 86_400
const now = Math.floor(Date.now() / 1000)
const itemEnd = now + 30 * DAY
const at = (seconds: number) => new Date(seconds * 1000)

const subscription = (status: string, overrides = {}) => ({
  id: 'sub_coach',
  status,
  created: 1780000000,
  livemode: true,
  cancel_at_period_end: false,
  items: { data: [{ current_period_end: itemEnd, price: { id: 'price_coach' } }] },
  ...overrides
})
const user = {
  id: 'user_coach',
  stripeCustomerId: 'cus_coach',
  stripeSubscriptionId: 'sub_coach',
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: at(itemEnd),
  subscriptionStartedAt: at(1780000000)
}
const stripeRow = (overrides = {}) => ({
  provider: 'STRIPE',
  externalId: 'sub_coach',
  productId: 'prod_1',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: at(itemEnd),
  lastEventAt: at(now - DAY),
  ...overrides
})
const storeRow = {
  provider: 'APPLE',
  externalId: 'store_1',
  productId: 'store_pro',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: at(now + 200 * DAY)
}
const storeEntitlement = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: storeRow.entitlementEnd
}
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }

const stripeReports = (...subscriptions: any[]) =>
  vi.mocked(stripe.subscriptions.list).mockResolvedValue({ data: subscriptions } as any)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user_coach' } } as any)
  vi.mocked(resolveSubscriptionTier).mockResolvedValue('PRO')
  vi.mocked(stripe.subscriptionSchedules.list).mockResolvedValue({ data: [] } as any)
  vi.mocked(ensureStripeCustomerForUser).mockResolvedValue({
    customerId: 'cus_coach',
    source: 'existing'
  })
  db.seed(user, [stripeRow()])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('POST /api/stripe/sync', () => {
  const rootEnd = now + 10 * DAY
  const sync = async () => {
    const handler = (await import('../../../../../server/api/stripe/sync.post')).default
    return handler({} as any)
  }

  it.each([
    ['item-only', itemEnd, undefined, itemEnd],
    ['root-only', undefined, rootEnd, rootEnd],
    ['conflicting', itemEnd, rootEnd, itemEnd],
    ['absent', undefined, undefined, null]
  ])('writes the %s period to provider and user', async (_name, item, root, expected) => {
    stripeReports(
      subscription('active', {
        current_period_end: root,
        items: { data: [{ current_period_end: item, price: { id: 'price_coach' } }] }
      })
    )

    await sync()

    const periodEnd = expected ? at(expected) : null
    expect(db.users[0]!.subscriptionPeriodEnd).toEqual(periodEnd)
    expect(db.rows[0]!.entitlementEnd).toEqual(periodEnd)
  })

  it('keeps past_due access until the period ends', async () => {
    stripeReports(subscription('past_due'))

    await sync()

    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'PRO',
      subscriptionStatus: 'PAST_DUE',
      subscriptionPeriodEnd: at(itemEnd)
    })
  })

  it.each(['incomplete', 'unpaid', 'paused'])('gives no access to %s', async (status) => {
    stripeReports(subscription(status))

    await sync()

    expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: 'sub_coach' })
    expect(db.rows[0]!.entitlementEnd).toBeNull()
  })

  it('uses the paid subscription over newer unpaid ones', async () => {
    stripeReports(
      subscription('unpaid', { id: 'sub_unpaid', created: 1782000000 }),
      subscription('incomplete', { id: 'sub_incomplete', created: 1781000000 }),
      subscription('past_due')
    )

    await sync()

    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'PRO',
      stripeSubscriptionId: 'sub_coach'
    })
  })

  it('keeps a valid store plan over a cheaper Stripe subscription', async () => {
    vi.mocked(resolveSubscriptionTier).mockResolvedValue('SUPPORTER')
    db.seed({ ...user, ...storeEntitlement }, [storeRow])
    stripeReports(subscription('active'))

    await expect(sync()).resolves.toMatchObject({ tier: 'PRO', subscriptionStatus: 'ACTIVE' })

    expect(db.users[0]).toMatchObject(storeEntitlement)
    expect(db.rows[1]).toMatchObject({ provider: 'STRIPE', tier: 'SUPPORTER', status: 'ACTIVE' })
  })

  it.each([
    ['nothing', []],
    ['only ended subscriptions', [subscription('canceled'), subscription('incomplete_expired')]]
  ])('expires the Stripe row when Stripe reports %s', async (_name, reported) => {
    stripeReports(...reported)

    await expect(sync()).resolves.toEqual({ status: 'synced_empty' })

    expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: null })
    expect(db.rows[0]).toMatchObject({ status: 'EXPIRED', entitlementEnd: null })
  })

  it('keeps a valid store plan when Stripe reports nothing', async () => {
    db.seed({ ...user, ...storeEntitlement }, [storeRow, stripeRow({ tier: 'SUPPORTER' })])
    stripeReports()

    await sync()

    expect(db.users[0]).toMatchObject({ ...storeEntitlement, stripeSubscriptionId: null })
    expect(db.rows.map((row) => row.status)).toEqual(['ACTIVE', 'EXPIRED'])
  })

  it('keeps a valid store plan when the stored Stripe customer no longer exists', async () => {
    db.seed({ ...user, ...storeEntitlement }, [storeRow, stripeRow()])
    vi.mocked(ensureStripeCustomerForUser).mockImplementation(async () => {
      Object.assign(db.users[0]!, none, { stripeCustomerId: null, stripeSubscriptionId: null })
      throw Object.assign(new Error('No customer'), { statusCode: 404 })
    })

    await expect(sync()).resolves.toEqual({ status: 'no_customer_id' })

    expect(db.users[0]).toMatchObject(storeEntitlement)
    expect(db.rows[1]!.status).toBe('EXPIRED')
  })

  it.each([
    ['an outdated subscription', [subscription('unpaid')]],
    ['nothing', []]
  ])('does not undo a newer webhook after reading %s', async (_name, reported) => {
    vi.mocked(stripe.subscriptions.list).mockImplementation((async () => {
      db.rows[0]!.lastEventAt = at(Math.floor(Date.now() / 1000) + 1)
      return { data: reported }
    }) as any)

    await sync()

    expect(db.users[0]).toMatchObject(user)
    expect(db.rows[0]!.status).toBe('ACTIVE')
  })

  it('keeps the subscription a webhook stored while an ended one was read', async () => {
    vi.mocked(stripe.subscriptions.list).mockImplementation((async () => {
      const later = at(Math.floor(Date.now() / 1000) + 1)
      Object.assign(db.rows[0]!, { status: 'EXPIRED', lastEventAt: later })
      db.rows.push({ ...stripeRow({ externalId: 'sub_new', lastEventAt: later }), userId: user.id })
      db.users[0]!.stripeSubscriptionId = 'sub_new'
      return { data: [subscription('active')] }
    }) as any)

    await sync()

    expect(db.users[0]).toMatchObject({ ...user, stripeSubscriptionId: 'sub_new' })
    expect(db.rows.map((row) => row.status)).toEqual(['EXPIRED', 'ACTIVE'])
  })

  it('accepts a webhook event from the same second as the sync', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: now * 1000 + 900 })
    stripeReports(subscription('active'))
    await sync()

    const unpaid = toStripeProviderState(subscription('unpaid') as any, 'PRO')
    const { stale } = await upsertProviderSubscription({
      userId: user.id,
      ...unpaid,
      lastEventAt: at(now)
    })

    expect(stale).toBe(false)
    expect(db.users[0]).toMatchObject(none)
  })

  describe('a plan from the earlier Stripe account', () => {
    const missing = Object.assign(new Error('No such subscription'), { code: 'resource_missing' })
    const earlier = {
      ...user,
      stripeSubscriptionId: 'sub_old',
      subscriptionPeriodEnd: at(now - DAY)
    }
    const oldRow = stripeRow({ externalId: 'sub_old', entitlementEnd: at(now - DAY) })
    const noCustomer = () =>
      vi
        .mocked(ensureStripeCustomerForUser)
        .mockRejectedValue(Object.assign(new Error('No customer'), { statusCode: 404 }))

    beforeEach(() => {
      db.seed(earlier, [oldRow])
      vi.mocked(stripe.subscriptions.retrieve).mockRejectedValue(missing)
    })

    it.each([
      ['no customer', null],
      ['a customer without subscriptions', []],
      ['only an ended subscription', [subscription('canceled')]],
      ['a failed new checkout', [subscription('incomplete')]]
    ])('is kept when Stripe has %s', async (_name, reported) => {
      if (reported) stripeReports(...reported)
      else noCustomer()

      await expect(sync()).resolves.toEqual({ status: 'kept_earlier_plan' })

      expect(db.users[0]).toMatchObject({
        subscriptionTier: 'PRO',
        subscriptionStatus: 'ACTIVE',
        stripeSubscriptionId: 'sub_old'
      })
      expect(db.rows[0]).toMatchObject({ status: 'ACTIVE', entitlementEnd: null })
    })

    it('survives a later unpaid subscription and store event', async () => {
      stripeReports()
      await sync()
      await upsertProviderSubscription({
        userId: user.id,
        ...storeRow,
        provider: 'APPLE',
        tier: 'SUPPORTER',
        status: 'EXPIRED'
      })

      expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
    })

    it('survives a store event after the backfill and the release step', async () => {
      db.seed(earlier)
      await ensureLegacyStripeSubscription(user.id)
      await keepEarlierStripeAccountPlan(stripe, user.id, [], at(now))
      // Production still runs this on the mobile app's requests until the release.
      await ensureLegacyStripeSubscription(user.id)
      await upsertProviderSubscription({
        userId: user.id,
        ...storeRow,
        provider: 'APPLE',
        tier: 'SUPPORTER',
        status: 'EXPIRED'
      })

      expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
      await expect(hasOtherPaidStripeSubscription(user.id, 'sub_failed')).resolves.toBe(true)
    })

    it('is kept next to a cheaper store plan', async () => {
      db.seed(earlier, [
        { ...oldRow, rawStatus: 'OLD_STRIPE_ACCOUNT_KEPT', entitlementEnd: null },
        { ...storeRow, tier: 'SUPPORTER' }
      ])
      stripeReports()

      await sync()

      expect(db.rows[0]).toMatchObject({ status: 'ACTIVE', tier: 'PRO' })
      expect(db.users[0]).toMatchObject({
        subscriptionTier: 'PRO',
        stripeSubscriptionId: 'sub_old'
      })
    })

    it('does not turn a lapsed store plan into a kept plan', async () => {
      const lapsed = { ...storeRow, entitlementEnd: at(now - 5) }
      stripeReports()
      for (const rows of [
        [lapsed],
        [lapsed, { ...oldRow, tier: 'SUPPORTER', status: 'CANCELED' }],
        // Copied from the store plan by an earlier version.
        [lapsed, { ...oldRow, productId: 'legacy:pro' }],
        [
          { ...lapsed, status: 'EXPIRED' as const },
          { ...oldRow, productId: 'legacy:pro', entitlementEnd: lapsed.entitlementEnd }
        ]
      ]) {
        db.seed({ ...earlier, subscriptionPeriodEnd: at(now - 5) }, rows)
        await expect(sync()).resolves.toEqual({ status: 'synced_empty' })
        expect(db.users[0]).toMatchObject(none)
      }
    })

    it.each([
      ['a copied row', 'sub_old', [{ ...oldRow, productId: 'legacy:pro' }]],
      ['no row', 'sub_old', []],
      ['no row and no id', null, []]
    ])('is kept after an ended store plan of its tier, with %s', async (_name, id, rows) => {
      const ended = { ...storeRow, status: 'EXPIRED' as const, entitlementEnd: at(now - 90 * DAY) }
      db.seed({ ...earlier, stripeSubscriptionId: id }, [ended, ...rows])
      stripeReports()

      await expect(sync()).resolves.toEqual({ status: 'kept_earlier_plan' })
      expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
    })

    it('does not displace a subscription paid while Stripe was asked', async () => {
      stripeReports()
      vi.mocked(stripe.subscriptions.retrieve).mockImplementation((async () => {
        const later = at(Math.floor(Date.now() / 1000) + 1)
        db.rows[0]!.status = 'EXPIRED'
        db.rows.push({
          ...stripeRow({ externalId: 'sub_new', lastEventAt: later }),
          userId: user.id
        })
        db.users[0]!.stripeSubscriptionId = 'sub_new'
        throw missing
      }) as any)

      await sync()

      expect(db.users[0]!.stripeSubscriptionId).toBe('sub_new')
      expect(db.rows.map((row) => row.status)).toEqual(['EXPIRED', 'ACTIVE'])
    })

    it('writes nothing in a dry run', async () => {
      await expect(
        keepEarlierStripeAccountPlan(stripe, user.id, [], at(now), { dryRun: true })
      ).resolves.toBe('PRO')
      expect(db.users[0]).toMatchObject(earlier)
      expect(db.rows[0]).toMatchObject(oldRow)
    })

    it('is replaced by a new paid subscription', async () => {
      stripeReports(subscription('active'))

      await expect(sync()).resolves.toMatchObject({ status: 'synced' })

      expect(db.users[0]).toMatchObject({ stripeSubscriptionId: 'sub_coach' })
      expect(db.rows[0]!.status).toBe('EXPIRED')
    })

    it('ends when Stripe knows the subscription after all', async () => {
      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription('canceled') as any)
      stripeReports()

      await expect(sync()).resolves.toEqual({ status: 'synced_empty' })

      expect(db.users[0]).toMatchObject(none)
    })

    it('changes nothing when Stripe cannot be reached', async () => {
      vi.mocked(stripe.subscriptions.retrieve).mockRejectedValue(new Error('timeout'))
      stripeReports()

      await expect(sync()).rejects.toThrow('timeout')

      expect(db.users[0]).toMatchObject(earlier)
    })

    it('does not bring back a canceled plan after its end', async () => {
      db.seed({ ...earlier, subscriptionStatus: 'CANCELED' }, [oldRow])
      stripeReports()

      await expect(sync()).resolves.toEqual({ status: 'synced_empty' })
      expect(db.users[0]).toMatchObject(none)
    })

    it('keeps a paid user without any subscription data', async () => {
      db.seed({ ...earlier, stripeSubscriptionId: null })
      noCustomer()

      await sync()
      await expect(sync()).resolves.toEqual({ status: 'kept_earlier_plan' })
      expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
      await expect(hasOtherPaidStripeSubscription(user.id, 'sub_failed')).resolves.toBe(true)
    })
  })

  it('skips contributors', async () => {
    const contributor = { ...user, subscriptionStatus: 'CONTRIBUTOR', subscriptionPeriodEnd: null }
    db.seed(contributor)

    await expect(sync()).resolves.toEqual({ status: 'skipped_contributor' })

    expect(db.users[0]).toMatchObject(contributor)
    expect(stripe.subscriptions.list).not.toHaveBeenCalled()
  })

  it('stores and clears a pending downgrade', async () => {
    const startsAt = now + 5 * DAY
    stripeReports(subscription('active'))
    vi.mocked(resolveSubscriptionTier).mockImplementation(async (item: any) =>
      item.price.id === 'price_next' ? 'SUPPORTER' : 'PRO'
    )
    vi.mocked(stripe.subscriptionSchedules.list).mockResolvedValueOnce({
      data: [{ phases: [{ start_date: startsAt, items: [{ price: 'price_next' }] }] }]
    } as any)

    await sync()
    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'PRO',
      pendingSubscriptionTier: 'SUPPORTER',
      pendingSubscriptionPeriodEnd: at(startsAt)
    })

    await sync()
    expect(db.users[0]).toMatchObject({
      pendingSubscriptionTier: null,
      pendingSubscriptionPeriodEnd: null
    })
  })

  it('sets the first start only once the subscription grants access', async () => {
    db.seed({ id: user.id, stripeCustomerId: 'cus_coach' })
    stripeReports(subscription('incomplete'))
    await sync()
    expect(db.users[0]!.subscriptionStartedAt).toBeNull()

    stripeReports(subscription('active'))
    await sync()
    expect(db.users[0]!.subscriptionStartedAt).toEqual(at(1780000000))
  })

  it('tells RevenueCat about a subscription the webhook has not stored yet', async () => {
    stripeReports(subscription('active', { id: 'sub_new' }))

    await sync()
    await sync()

    expect(trackStripeInRevenueCat).toHaveBeenCalledTimes(1)
    expect(trackStripeInRevenueCat).toHaveBeenCalledWith('user_coach', 'sub_new')
  })

  it('requires an authenticated session', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null as any)

    await expect(sync()).rejects.toMatchObject({ statusCode: 401 })
    expect(db.prisma.user.update).not.toHaveBeenCalled()
  })
})

describe('subscription sync CLI audit', () => {
  const state = (status: string, tier: 'PRO' | 'SUPPORTER' = 'PRO') =>
    toStripeProviderState(subscription(status) as any, tier)

  it.each([
    ['ended', null, []],
    ['active', state('active'), []],
    ['past_due', state('past_due'), []],
    ['unpaid', state('unpaid'), []],
    ['ended with a store plan', null, [storeRow]],
    [
      'cancelled next to an equal store plan',
      { ...state('active'), status: 'CANCELED' as const },
      [storeRow]
    ],
    [
      'equal to a store plan in tier and end',
      { ...state('active'), status: 'CANCELED' as const },
      [{ ...storeRow, entitlementEnd: at(itemEnd) }]
    ],
    ['cheaper than a store plan', state('active', 'SUPPORTER'), [storeRow]]
  ])('previews exactly what --fix stores: %s', async (_name, next, storeRows) => {
    db.seed({ ...user, subscriptionTier: 'SUPPORTER' }, [stripeRow(), ...storeRows])
    const preview = () => previewStripeSubscription(db.users[0] as any, db.rows as any, next)

    const { expected, hasMismatch } = preview()
    expect(hasMismatch).toBe(true)

    await recordStripeSubscription(user.id, next, at(now))

    expect(db.users[0]).toMatchObject(expected)
    expect(preview().hasMismatch).toBe(false)
  })

  it('does not give an unpaid user access again', async () => {
    const { expected } = previewStripeSubscription(
      user as any,
      [stripeRow()] as any,
      state('unpaid')
    )
    expect(expected).toMatchObject(none)
  })
})

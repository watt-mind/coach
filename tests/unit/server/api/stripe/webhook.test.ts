import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stripe } from '../../../../../server/utils/stripe'
import * as dbModule from '../../../../../server/utils/db'
import { auditLogRepository } from '../../../../../server/utils/repositories/auditLogRepository'
import { resolveSubscriptionTier } from '../../../../../server/utils/subscription-tier'
import { upsertProviderSubscription } from '../../../../../server/utils/provider-subscriptions'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'
import { trackStripeInRevenueCat } from '../../../../../server/utils/revenuecat'
import { resolveEffectiveTier } from '../../../../../shared/effective-tier'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

const { prisma } = dbModule
const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readRawBody', async (event: any) => event.__rawBody)
vi.stubGlobal('getHeader', (event: any, name: string) => event.__headers?.[name])
vi.stubGlobal('useRuntimeConfig', () => ({ stripeWebhookSecret: 'whsec_test_secret' }))
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})

// `useRuntimeConfig` in webhook.post.ts is auto-imported from `#app/nuxt` at transform
// time (not resolved via the global stub above), so it must be mocked at the module level
// to avoid the real Nuxt composable throwing NUXT_E1001 outside of an app context.
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ stripeWebhookSecret: 'whsec_test_secret' }),
  useNuxtApp: () => ({ $config: { stripeWebhookSecret: 'whsec_test_secret' } })
}))

vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})

vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    webhooks: {
      constructEvent: vi.fn()
    },
    invoices: { retrieve: vi.fn(async () => ({ status: 'open' })) },
    subscriptions: {
      retrieve: vi.fn(),
      list: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: {
    log: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn()
}))

vi.mock('../../../../../server/utils/subscription-tier', () => ({
  getPriceProductId: vi.fn(() => 'prod_1'),
  resolveSubscriptionTier: vi.fn(async () => 'PRO')
}))

vi.mock('../../../../../server/utils/provider-subscriptions', async (importOriginal) => {
  const actual = await importOriginal<any>()
  return { ...actual, upsertProviderSubscription: vi.fn(actual.upsertProviderSubscription) }
})

vi.mock('../../../../../server/utils/revenuecat', () => ({
  trackStripeInRevenueCat: vi.fn()
}))

const getHandler = async () =>
  (await import('../../../../../server/api/stripe/webhook.post')).default

const buildEvent = (rawBody: string, headers: Record<string, string> = {}) => ({
  __rawBody: rawBody,
  __headers: headers
})

describe('POST /api/stripe/webhook error sanitization', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'user_coach' } as any)
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('returns a sanitized message when signature verification fails, without leaking internal error details', async () => {
    const handler = await getHandler()

    const sensitiveMessage =
      'No signatures found matching the expected signature for payload. Are you passing the raw request body? secret=whsec_super_secret_value'
    vi.mocked(stripe.webhooks.constructEvent).mockImplementation(() => {
      throw new Error(sensitiveMessage)
    })

    const event = buildEvent('{"type":"checkout.session.completed"}', {
      'stripe-signature': 'bad-signature'
    })

    await expect(handler(event as any)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Webhook verification failed'
    })

    // Ensure the raw error message never leaks into the thrown error.
    await handler(event as any).catch((err: any) => {
      expect(err.message).not.toContain(sensitiveMessage)
      expect(err.message).not.toContain('whsec_super_secret_value')
    })

    // But it must still be logged server-side for debugging.
    const loggedSensitive = consoleErrorSpy.mock.calls.some((call: unknown[]) =>
      call.some((arg) =>
        arg instanceof Error
          ? arg.message.includes(sensitiveMessage)
          : typeof arg === 'string' && arg.includes(sensitiveMessage)
      )
    )
    expect(loggedSensitive).toBe(true)
  })

  it('returns a sanitized message when event processing fails, without leaking internal error details', async () => {
    const handler = await getHandler()

    vi.mocked(stripe.webhooks.constructEvent).mockReturnValue({
      type: 'checkout.session.completed',
      id: 'evt_123',
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: 'cs_123', customer: 'cus_123' } }
    } as any)

    const sensitiveMessage = 'relation "users" violates foreign key constraint on column secret_id'
    vi.mocked(auditLogRepository.log).mockRejectedValue(new Error(sensitiveMessage))

    const event = buildEvent('{"type":"checkout.session.completed"}', {
      'stripe-signature': 'good-signature'
    })

    await expect(handler(event as any)).rejects.toMatchObject({
      statusCode: 500,
      message: 'Webhook processing failed'
    })

    await handler(event as any).catch((err: any) => {
      expect(err.message).not.toContain(sensitiveMessage)
    })

    const loggedSensitive = consoleErrorSpy.mock.calls.some((call: unknown[]) =>
      call.some((arg) =>
        arg instanceof Error
          ? arg.message.includes(sensitiveMessage)
          : typeof arg === 'string' && arg.includes(sensitiveMessage)
      )
    )
    expect(loggedSensitive).toBe(true)
  })
})

describe('POST /api/stripe/webhook customer ownership', () => {
  const customerId = 'cus_coach'
  const user = {
    id: 'user_coach',
    stripeCustomerId: customerId,
    subscriptionTier: 'PRO',
    subscriptionStatus: 'ACTIVE',
    subscriptionStartedAt: new Date('2026-01-01')
  }
  const subscription = {
    id: 'sub_coach',
    customer: customerId,
    status: 'active',
    created: 1780000000,
    current_period_end: Math.floor(Date.now() / 1000) + 86_400,
    livemode: true,
    cancel_at_period_end: false,
    items: { data: [{ price: { id: 'price_coach', product: 'prod_coach' } }] }
  }

  async function deliver(type: string, object: Record<string, unknown>, created = 1785000000) {
    vi.mocked(stripe.webhooks.constructEvent).mockReturnValue({
      id: 'evt_ownership',
      type,
      created,
      data: { object }
    } as any)
    const handler = await getHandler()
    return handler(buildEvent('{}', { 'stripe-signature': 'valid-signature' }) as any)
  }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('E2E_MODE', 'false')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.mocked(resolveSubscriptionTier).mockRejectedValue(new Error('Unrelated product'))
    vi.mocked(stripe.subscriptions.list).mockResolvedValue({ data: [] } as any)
    db.seed({ id: 'user_unrelated', stripeCustomerId: 'cus_someone_else' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it.each([
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
    'checkout.session.completed',
    'invoice.payment_failed',
    'invoice.payment_succeeded',
    'invoice.paid'
  ])('acknowledges unrelated %s without processing it', async (type) => {
    await expect(
      deliver(type, { ...subscription, customer: 'cus_unrelated', subscription: 'sub_other' })
    ).resolves.toEqual({ received: true })

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { stripeCustomerId: 'cus_unrelated' },
      select: { id: true }
    })
    expect(auditLogRepository.log).not.toHaveBeenCalled()
    expect(resolveSubscriptionTier).not.toHaveBeenCalled()
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled()
    expect(prisma.user.findMany).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
    expect(upsertProviderSubscription).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(trackStripeInRevenueCat).not.toHaveBeenCalled()
  })

  it('acknowledges an event with no customer without querying or writing data', async () => {
    await expect(deliver('payout.paid', { id: 'po_unrelated' })).resolves.toEqual({
      received: true
    })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(auditLogRepository.log).not.toHaveBeenCalled()
    expect(resolveSubscriptionTier).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  it('still verifies signatures before looking up ownership', async () => {
    const handler = await getHandler()
    vi.mocked(stripe.webhooks.constructEvent).mockImplementation(() => {
      throw new Error('Invalid signature')
    })

    await expect(
      handler(buildEvent('{}', { 'stripe-signature': 'invalid' }) as any)
    ).rejects.toMatchObject({ statusCode: 400, message: 'Webhook verification failed' })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(auditLogRepository.log).not.toHaveBeenCalled()
  })

  it('returns 500 on ownership lookup failure so Stripe can retry', async () => {
    vi.mocked(prisma.user.findUnique).mockRejectedValue(new Error('Database unavailable'))

    await expect(deliver('customer.subscription.created', subscription)).rejects.toMatchObject({
      statusCode: 500,
      message: 'Webhook processing failed'
    })
    expect(resolveSubscriptionTier).not.toHaveBeenCalled()
    expect(upsertProviderSubscription).not.toHaveBeenCalled()
  })

  it('accepts and records an unknown product of a Coach Watts customer', async () => {
    db.seed(user)

    await expect(deliver('customer.subscription.updated', subscription)).resolves.toEqual({
      received: true
    })
    expect(resolveSubscriptionTier).toHaveBeenCalled()
    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STRIPE_PRODUCT_MAPPING_FAILED' })
    )
    expect(upsertProviderSubscription).not.toHaveBeenCalled()
  })

  it.each([
    'customer.subscription.created',
    'customer.subscription.updated',
    'checkout.session.completed'
  ])('continues processing %s for a Coach Watts customer', async (type) => {
    db.seed({ ...user, subscriptionTier: 'FREE', subscriptionStatus: 'NONE' })
    vi.mocked(resolveSubscriptionTier).mockResolvedValue('PRO')
    vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription as any)

    await expect(
      deliver(type, { ...subscription, subscription: subscription.id })
    ).resolves.toEqual({ received: true })

    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({ userId: user.id })
    )
    expect(upsertProviderSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ userId: user.id, externalId: subscription.id, tier: 'PRO' }),
      expect.objectContaining({ supersede: true })
    )
    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE',
      stripeSubscriptionId: subscription.id
    })
  })

  describe('stored entitlement', () => {
    const DAY = 86_400
    const now = Math.floor(Date.now() / 1000)
    const itemEnd = now + 30 * DAY
    const rootEnd = now + 10 * DAY
    const at = (seconds: number) => new Date(seconds * 1000)

    const withPeriods = (item?: number, root?: number) => ({
      ...subscription,
      current_period_end: root,
      items: {
        data: [{ price: { id: 'price_coach', product: 'prod_coach' }, current_period_end: item }]
      }
    })
    const stripeRow = (overrides = {}) => ({
      provider: 'STRIPE',
      externalId: 'sub_coach',
      productId: 'prod_coach',
      tier: 'SUPPORTER',
      status: 'ACTIVE',
      entitlementEnd: at(itemEnd),
      lastEventAt: at(1784000000),
      ...overrides
    })
    const storeRow = (provider = 'APPLE') => ({
      provider,
      externalId: 'store_1',
      productId: 'store_pro',
      tier: 'PRO',
      status: 'ACTIVE',
      entitlementEnd: at(now + 200 * DAY)
    })
    const storeEntitlement = {
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE',
      subscriptionPeriodEnd: at(now + 200 * DAY)
    }
    const none = {
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null
    }
    const accessAt = (seconds?: number) =>
      resolveEffectiveTier({ ...(db.users[0] as any), now: at(seconds ?? now) })

    beforeEach(() => {
      vi.mocked(resolveSubscriptionTier).mockResolvedValue('PRO')
      db.seed(user)
    })

    it.each([
      ['item-only', itemEnd, undefined, itemEnd],
      ['root-only', undefined, rootEnd, rootEnd],
      ['conflicting', itemEnd, rootEnd, itemEnd],
      ['absent', undefined, undefined, null]
    ])('writes the %s period to provider and user', async (_name, item, root, expected) => {
      for (const type of ['customer.subscription.created', 'customer.subscription.updated']) {
        db.seed(user)
        await deliver(type, withPeriods(item, root))

        const periodEnd = expected ? at(expected) : null
        expect(db.rows[0]!.entitlementEnd).toEqual(periodEnd)
        expect(db.users[0]!.subscriptionPeriodEnd).toEqual(periodEnd)
      }
    })

    it.each([
      ['past_due', 'PRO'],
      ['unpaid', 'FREE'],
      ['incomplete', 'FREE'],
      ['incomplete_expired', 'FREE'],
      ['paused', 'FREE']
    ])('resolves a %s subscription with a future period to %s', async (status, tier) => {
      await deliver('customer.subscription.updated', { ...withPeriods(itemEnd), status })

      expect(accessAt()).toBe(tier)
      expect(db.rows[0]!.entitlementEnd).toEqual(tier === 'FREE' ? null : at(itemEnd))
      expect(db.users[0]).toMatchObject(
        tier === 'FREE'
          ? none
          : { subscriptionStatus: 'PAST_DUE', subscriptionPeriodEnd: at(itemEnd) }
      )
    })

    it.each(['active', 'trialing'])(
      'reads the renewed period when a late %s event carries an ended one',
      async (status) => {
        db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [
          stripeRow({ tier: 'PRO', entitlementEnd: at(now - 60) })
        ])
        vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(withPeriods(itemEnd) as any)

        await deliver('customer.subscription.updated', { ...withPeriods(now - 60), status })

        expect(accessAt()).toBe('PRO')
        expect(db.rows[0]).toMatchObject({
          entitlementEnd: at(itemEnd),
          lastEventAt: at(1785000000)
        })
      }
    )

    it('leaves the plan alone when the renewed period cannot be read', async () => {
      db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [stripeRow({ tier: 'PRO' })])
      const before = [{ ...db.users[0] }, { ...db.rows[0] }]
      vi.mocked(stripe.subscriptions.retrieve).mockRejectedValue(new Error('Stripe unavailable'))

      await expect(
        deliver('customer.subscription.updated', withPeriods(now - 60))
      ).rejects.toMatchObject({ statusCode: 500 })

      expect([db.users[0], db.rows[0]]).toEqual(before)
    })

    it.each([
      ['by flag', { cancel_at_period_end: true }],
      ['by date', { cancel_at_period_end: false, cancel_at: itemEnd }]
    ])('keeps a cancellation %s paid until the item period ends', async (_name, fields) => {
      await deliver('customer.subscription.updated', { ...withPeriods(itemEnd), ...fields })

      expect(db.users[0]!.subscriptionStatus).toBe('CANCELED')
      expect(accessAt(itemEnd - 1)).toBe('PRO')
      expect(accessAt(itemEnd + 1)).toBe('FREE')
    })

    it.each(['APPLE', 'GOOGLE'])(
      'keeps a valid %s plan when the Stripe subscription is deleted',
      async (provider) => {
        db.seed({ ...user, ...storeEntitlement, stripeSubscriptionId: 'sub_coach' }, [
          storeRow(provider),
          stripeRow()
        ])

        await deliver('customer.subscription.deleted', subscription)

        expect(db.users[0]).toMatchObject({ ...storeEntitlement, stripeSubscriptionId: null })
        expect(db.rows[1]).toMatchObject({ status: 'EXPIRED', tier: 'SUPPORTER' })
        // The email says that the account is on the free plan now.
        expect(dispatchTask).not.toHaveBeenCalledWith('send-email', expect.anything())
      }
    )

    it.each(['active', 'past_due', 'unpaid', 'incomplete'])(
      'keeps a valid store plan when a cheaper Stripe subscription is %s',
      async (status) => {
        vi.mocked(resolveSubscriptionTier).mockResolvedValue('SUPPORTER')
        db.seed({ ...user, ...storeEntitlement }, [storeRow()])

        await deliver('customer.subscription.updated', { ...withPeriods(itemEnd), status })

        expect(db.users[0]).toMatchObject({
          ...storeEntitlement,
          stripeSubscriptionId: 'sub_coach'
        })
      }
    )

    describe('events from the same second', () => {
      const stored = { ...user, stripeSubscriptionId: 'sub_coach' }
      const inStripe = (value: object) =>
        vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(value as any)

      it('do not bring back a subscription that Stripe shows as ended', async () => {
        db.seed(stored, [stripeRow({ tier: 'PRO' })])
        inStripe({ ...withPeriods(itemEnd), status: 'canceled' })

        await deliver('customer.subscription.deleted', subscription)
        await deliver('customer.subscription.updated', withPeriods(itemEnd))

        expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: null })
        expect(db.rows[0]!.status).toBe('EXPIRED')
      })

      it('do not end a paid subscription with its earlier unpaid state', async () => {
        db.seed(stored, [stripeRow({ tier: 'PRO' })])
        inStripe(withPeriods(itemEnd))

        await deliver('customer.subscription.updated', withPeriods(itemEnd))
        await deliver('customer.subscription.created', {
          ...withPeriods(itemEnd),
          status: 'incomplete'
        })

        expect(accessAt()).toBe('PRO')
        expect(db.users[0]!.subscriptionStatus).toBe('ACTIVE')
      })
    })

    it('removes access when the only plan is deleted', async () => {
      db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [stripeRow({ tier: 'PRO' })])

      await deliver('customer.subscription.deleted', subscription)

      expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: null })
      expect(dispatchTask).toHaveBeenCalledWith(
        'send-email',
        expect.objectContaining({
          templateKey: 'SubscriptionCanceled',
          props: expect.objectContaining({ tier: 'PRO' })
        })
      )
    })

    it('sends no email about the free plan while a promotional grant gives access', async () => {
      db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [stripeRow({ tier: 'PRO' })])
      vi.mocked(prisma.partnerCampaignRedemption.findFirst).mockResolvedValueOnce({
        grantedTier: 'PRO',
        endsAt: at(now + 30 * DAY),
        campaign: {}
      } as any)

      await deliver('customer.subscription.deleted', subscription)

      expect(db.users[0]).toMatchObject(none)
      expect(dispatchTask).not.toHaveBeenCalledWith('send-email', expect.anything())
    })

    it.each([
      ['customer.subscription.deleted', 'canceled'],
      ['customer.subscription.updated', 'unpaid']
    ])('keeps a paid subscription when %s arrives for an older one', async (type, status) => {
      const paying = {
        ...user,
        stripeSubscriptionId: 'sub_new',
        subscriptionPeriodEnd: at(itemEnd)
      }
      db.seed(paying, [
        stripeRow({ status: 'EXPIRED' }),
        stripeRow({ externalId: 'sub_new', tier: 'PRO' })
      ])

      await deliver(type, { ...withPeriods(itemEnd), status })

      expect(db.users[0]).toMatchObject(paying)
      expect(db.rows[1]!.status).toBe('ACTIVE')
      expect(dispatchTask).not.toHaveBeenCalled()
    })

    describe('late events of a subscription that ended beside a paid one', () => {
      const T1 = 1785000000
      const T2 = T1 + 100
      const paying = {
        ...user,
        stripeSubscriptionId: 'sub_new',
        subscriptionPeriodEnd: at(itemEnd)
      }
      const newRow = stripeRow({ externalId: 'sub_new', tier: 'PRO' })
      const oldRow = () => db.rows.find((row) => row.externalId === 'sub_coach')
      const endings: [string, string][] = [
        ['customer.subscription.deleted', 'canceled'],
        ['customer.subscription.updated', 'unpaid']
      ]

      beforeEach(() => {
        vi.mocked(resolveSubscriptionTier).mockResolvedValue('SUPPORTER')
      })

      describe.each([
        ['a stored row', [stripeRow({ status: 'EXPIRED' }), newRow]],
        ['no row', [newRow]]
      ])('with %s', (_name, rows) => {
        it.each(endings)('keeps the paid plan after %s (%s)', async (type, status) => {
          db.seed(paying, rows)

          await deliver(type, { ...withPeriods(itemEnd), status }, T2)
          expect(oldRow()).toMatchObject({ status: 'EXPIRED', lastEventAt: at(T2) })

          await deliver('customer.subscription.updated', withPeriods(itemEnd), T1)

          expect(db.users[0]).toMatchObject(paying)
          expect(oldRow()!.status).toBe('EXPIRED')
          expect(db.rows.find((row) => row.externalId === 'sub_new')!.status).toBe('ACTIVE')
          expect(dispatchTask).not.toHaveBeenCalled()
        })

        it.each(endings)('stays free once both ended, first by %s (%s)', async (type, status) => {
          db.seed(paying, rows)

          await deliver(type, { ...withPeriods(itemEnd), status }, T2)
          await deliver('customer.subscription.deleted', { ...subscription, id: 'sub_new' }, T2 + 1)
          await deliver('customer.subscription.updated', withPeriods(itemEnd), T1)

          expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: null })
        })
      })

      it('returns access when the unpaid subscription is paid again', async () => {
        db.seed(paying, [newRow])

        await deliver(
          'customer.subscription.updated',
          { ...withPeriods(itemEnd), status: 'unpaid' },
          T2
        )
        await deliver('customer.subscription.deleted', { ...subscription, id: 'sub_new' }, T2 + 1)
        expect(accessAt()).toBe('FREE')

        await deliver('customer.subscription.updated', withPeriods(itemEnd), T2 + 2)

        expect(accessAt()).toBe('SUPPORTER')
        expect(db.users[0]!.stripeSubscriptionId).toBe('sub_coach')
      })
    })

    describe('stored id when an older subscription is deleted', () => {
      const deleteOld = () => deliver('customer.subscription.deleted', subscription)
      const newRow = (overrides = {}) => stripeRow({ externalId: 'sub_new', ...overrides })

      it.each([
        ['is waiting for its renewal event', { entitlementEnd: at(now - 60) }],
        ['is waiting for its first payment', { status: 'PAST_DUE', entitlementEnd: null }],
        ['was refunded', { status: 'REVOKED', rawStatus: 'STRIPE_PAYMENT_REFUNDED' }]
      ])('keeps the id of a newer one that %s', async (_name, overrides) => {
        db.seed({ ...user, stripeSubscriptionId: 'sub_new' }, [stripeRow(), newRow(overrides)])

        await deleteOld()

        expect(db.users[0]!.stripeSubscriptionId).toBe('sub_new')
      })

      it('keeps an id stored while the deletion was handled', async () => {
        db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [stripeRow()])
        const upsert = vi.mocked(upsertProviderSubscription).getMockImplementation()!
        vi.mocked(upsertProviderSubscription).mockImplementationOnce(async (...args) => {
          const result = await upsert(...args)
          db.rows.push({ ...newRow(), userId: user.id })
          db.users[0]!.stripeSubscriptionId = 'sub_new'
          return result
        })

        await deleteOld()

        expect(db.users[0]!.stripeSubscriptionId).toBe('sub_new')
      })

      it('clears the id of a newer one that ended before', async () => {
        db.seed({ ...user, stripeSubscriptionId: 'sub_new' }, [
          stripeRow(),
          newRow({ status: 'EXPIRED' })
        ])

        await deleteOld()

        expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: null })
      })

      it('moves the id to the subscription that still pays', async () => {
        db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [stripeRow(), newRow()])

        await deleteOld()

        expect(db.users[0]).toMatchObject({
          subscriptionTier: 'SUPPORTER',
          stripeSubscriptionId: 'sub_new'
        })
        expect(dispatchTask).not.toHaveBeenCalled()
      })
    })

    describe('when the last stored plan ends', () => {
      const other = (overrides = {}) => ({
        ...withPeriods(itemEnd),
        id: 'sub_other',
        ...overrides
      })
      const stripeShows = (...items: unknown[]) =>
        vi.mocked(stripe.subscriptions.list).mockResolvedValue({ data: items } as any)
      const endings: [string, string][] = [
        ['customer.subscription.deleted', 'canceled'],
        ['customer.subscription.updated', 'unpaid']
      ]
      const end = ([type, status]: [string, string]) =>
        deliver(type, { ...withPeriods(itemEnd), status })
      const paying = { ...user, stripeSubscriptionId: 'sub_coach' }

      beforeEach(() => {
        vi.mocked(resolveSubscriptionTier).mockResolvedValue('SUPPORTER')
      })

      it.each(endings)('keeps a plan that Stripe still shows as paid, %s', async (...ending) => {
        for (const rows of [
          [stripeRow({ tier: 'PRO' }), stripeRow({ externalId: 'sub_other', status: 'EXPIRED' })],
          [stripeRow({ tier: 'PRO' })]
        ]) {
          db.seed(paying, rows)
          stripeShows(withPeriods(itemEnd), other())

          await end(ending)

          expect(db.users[0]).toMatchObject({
            subscriptionTier: 'SUPPORTER',
            subscriptionStatus: 'ACTIVE',
            subscriptionPeriodEnd: at(itemEnd),
            stripeSubscriptionId: 'sub_other'
          })
          expect(dispatchTask).not.toHaveBeenCalled()
        }
      })

      it.each(endings)('ends access when Stripe shows no paid plan, %s', async (...ending) => {
        db.seed(paying, [stripeRow({ tier: 'PRO' })])
        stripeShows(other({ status: 'unpaid' }), other({ status: 'incomplete' }))

        await end(ending)

        expect(db.users[0]).toMatchObject(none)
      })

      it('changes nothing until Stripe can be read', async () => {
        db.seed(paying, [stripeRow({ tier: 'PRO' })])
        const before = structuredClone([db.users[0], db.rows[0]])
        vi.mocked(stripe.subscriptions.list).mockRejectedValue(new Error('Stripe unavailable'))
        await expect(end(endings[0]!)).rejects.toMatchObject({ statusCode: 500 })

        stripeShows(other())
        vi.mocked(resolveSubscriptionTier).mockRejectedValue(
          Object.assign(new Error('Stripe unavailable'), { type: 'StripeConnectionError' })
        )
        await expect(end(endings[0]!)).rejects.toMatchObject({ statusCode: 500 })

        expect([db.users[0], db.rows[0]]).toEqual(before)
      })

      it('ends access when the Stripe customer was deleted', async () => {
        db.seed(paying, [stripeRow({ tier: 'PRO' })])
        vi.mocked(stripe.subscriptions.list).mockRejectedValue(
          Object.assign(new Error('No such customer'), { code: 'resource_missing' })
        )

        await end(endings[0]!)

        expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: null })
      })

      it('counts an unknown product only when it is stored as a plan of ours', async () => {
        vi.mocked(resolveSubscriptionTier).mockRejectedValue(new Error('Unknown product'))
        stripeShows(other())

        db.seed(paying, [stripeRow({ tier: 'PRO' })])
        await end(endings[0]!)
        expect(db.users[0]).toMatchObject(none)

        db.seed(paying, [
          stripeRow({ tier: 'SUPPORTER' }),
          stripeRow({ externalId: 'sub_other', tier: 'PRO', status: 'EXPIRED' })
        ])
        await end(endings[0]!)
        expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO' })
      })
    })

    it('does not count a RevenueCat copy of the deleted subscription as another plan', async () => {
      db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [
        stripeRow({ tier: 'PRO' }),
        stripeRow({ externalId: 'user_coach:STRIPE:prod_coach', tier: 'PRO' })
      ])

      await deliver('customer.subscription.deleted', subscription)

      expect(db.users[0]).toMatchObject({ ...none, stripeSubscriptionId: null })
      expect(db.rows.map((row) => row.status)).toEqual(['EXPIRED', 'EXPIRED'])
    })

    it.each(['customer.subscription.updated', 'customer.subscription.deleted'])(
      'ignores a stale %s event',
      async (type) => {
        db.seed({ ...user, stripeSubscriptionId: 'sub_coach' }, [
          stripeRow({ tier: 'PRO', lastEventAt: at(1786000000) })
        ])
        const before = { ...db.users[0] }

        await deliver(type, { ...subscription, status: 'unpaid' })

        expect(db.users[0]).toEqual(before)
        expect(prisma.user.update).not.toHaveBeenCalled()
        expect(dispatchTask).not.toHaveBeenCalled()
      }
    )

    it.each([
      ['customer.subscription.updated', 'unpaid'],
      ['customer.subscription.deleted', 'canceled']
    ])('leaves a contributor alone on %s', async (type, status) => {
      const contributor = { ...user, subscriptionStatus: 'CONTRIBUTOR' }
      db.seed(contributor)

      await deliver(type, { ...subscription, status })

      expect(db.users[0]).toMatchObject({
        ...contributor,
        subscriptionPeriodEnd: null,
        stripeSubscriptionId: null
      })
    })

    it('records the first start and sends one welcome email', async () => {
      db.seed({ ...user, ...none, subscriptionStartedAt: null })

      await deliver('customer.subscription.created', {
        ...withPeriods(itemEnd),
        status: 'incomplete'
      })
      expect(db.users[0]!.subscriptionStartedAt).toBeNull()
      expect(dispatchTask).not.toHaveBeenCalled()

      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(withPeriods(itemEnd) as any)
      await deliver('customer.subscription.updated', withPeriods(itemEnd))
      await deliver('customer.subscription.updated', withPeriods(itemEnd))

      expect(db.users[0]!.subscriptionStartedAt).toEqual(at(subscription.created))
      expect(dispatchTask).toHaveBeenCalledTimes(1)
      expect(dispatchTask).toHaveBeenCalledWith(
        'send-email',
        expect.objectContaining({ eventKey: 'SUBSCRIPTION_STARTED_PRO' })
      )
      expect(trackStripeInRevenueCat).toHaveBeenCalledWith(user.id, 'sub_coach')
    })

    describe('email keys', () => {
      const emails = () => vi.mocked(dispatchTask).mock.calls.map(([, payload]) => payload as any)
      const invoice = (overrides = {}) => ({
        id: 'in_1',
        customer: customerId,
        billing_reason: 'subscription_cycle',
        attempt_count: 1,
        amount_due: 999,
        amount_paid: 999,
        currency: 'usd',
        parent: { subscription_details: { subscription: 'sub_coach' } },
        ...overrides
      })

      beforeEach(() => {
        vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(withPeriods(itemEnd) as any)
      })

      it.each([
        [
          'PaymentSucceeded',
          'invoice.payment_succeeded',
          invoice(),
          'INVOICE_PAYMENT_SUCCEEDED_in_1',
          'stripe-payment-succeeded:in_1'
        ],
        [
          'PaymentFailed',
          'invoice.payment_failed',
          invoice(),
          'INVOICE_PAYMENT_FAILED_in_1',
          'stripe-payment-failed:in_1:1'
        ],
        [
          'SubscriptionStarted',
          'customer.subscription.created',
          withPeriods(itemEnd),
          'SUBSCRIPTION_STARTED_PRO',
          'stripe-subscription-started:sub_coach'
        ],
        [
          'SubscriptionCanceled',
          'customer.subscription.deleted',
          subscription,
          'SUBSCRIPTION_CANCELED_user_coach',
          'stripe-subscription-canceled:sub_coach'
        ]
      ])('are the same when a %s event is replayed', async (template, type, object, event, key) => {
        for (let delivery = 0; delivery < 2; delivery++) {
          // Both deliveries read the user before either has stored anything.
          db.seed({ ...user, subscriptionStartedAt: null })
          await deliver(type, object)
        }

        expect(emails()).toHaveLength(2)
        for (const email of emails()) {
          expect(email).toMatchObject({
            templateKey: template,
            eventKey: event,
            audience: 'TRANSACTIONAL',
            idempotencyKey: key
          })
        }
      })

      it('are shared by the checkout and created events of one subscription', async () => {
        vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(withPeriods(itemEnd) as any)
        for (const [type, object] of [
          ['checkout.session.completed', { customer: customerId, subscription: 'sub_coach' }],
          ['customer.subscription.created', withPeriods(itemEnd)]
        ] as const) {
          db.seed({ ...user, subscriptionStartedAt: null })
          await deliver(type, object)
        }

        expect(emails()).toHaveLength(2)
        expect(new Set(emails().map((email) => email.idempotencyKey)).size).toBe(1)
      })

      it('differ between attempts and invoices', async () => {
        await deliver('invoice.payment_failed', invoice())
        await deliver('invoice.payment_failed', invoice({ attempt_count: 2 }))
        await deliver('invoice.payment_failed', invoice({ id: 'in_2' }))
        await deliver('invoice.payment_succeeded', invoice())
        await deliver('invoice.payment_succeeded', invoice({ id: 'in_2' }))

        expect(new Set(emails().map((email) => email.idempotencyKey)).size).toBe(5)
      })

      it('are not sent for a payment that went through or cost nothing', async () => {
        vi.mocked(stripe.invoices.retrieve).mockResolvedValueOnce({ status: 'paid' } as any)
        await deliver('invoice.payment_failed', invoice())
        await deliver('invoice.payment_succeeded', invoice({ amount_paid: 0 }))

        expect(emails()).toEqual([])
      })

      it('do not change that a failed dispatch is ignored', async () => {
        vi.mocked(dispatchTask).mockRejectedValue(new Error('Queue unavailable'))

        await expect(deliver('invoice.payment_failed', invoice())).resolves.toEqual({
          received: true
        })
      })
    })
  })
})

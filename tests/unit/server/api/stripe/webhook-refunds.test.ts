import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import { stripe } from '../../../../../server/utils/stripe'
import {
  previewStripeSubscription,
  recordStripeSubscription,
  toStripeProviderState
} from '../../../../../server/utils/stripe-subscription-sync'
import { applyRefundHold } from '../../../../../server/utils/stripe-refunds'
import { STRIPE_REFUNDED_STATUS } from '../../../../../server/utils/provider-subscriptions'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readRawBody', async () => '{}')
vi.stubGlobal('getHeader', () => 'signature')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({ stripeWebhookSecret: 'secret' }) }))
vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  return { db, prisma: db.prisma }
})
vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    webhooks: { constructEvent: vi.fn() },
    subscriptions: { retrieve: vi.fn(), list: vi.fn() },
    invoices: { list: vi.fn() },
    invoicePayments: { list: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../../server/utils/subscription-tier', () => ({
  getPriceProductId: () => 'prod_1',
  resolveSubscriptionTier: vi.fn(async () => 'PRO')
}))
vi.mock('../../../../../server/utils/revenuecat', () => ({ trackStripeInRevenueCat: vi.fn() }))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }

const DAY = 86_400
const now = Math.floor(Date.now() / 1000)
const at = (seconds: number) => new Date(seconds * 1000)
const end = now + 20 * DAY

type Invoice = {
  id: string
  sub: string | null
  start: number
  end: number
  paid: number
  status?: string
  payments: { pi: string; refunded: boolean }[]
}
let invoices: Invoice[]
let subscriptions: Record<string, any>

const invoice = (id: string, overrides: Partial<Invoice> = {}): Invoice => ({
  id,
  sub: 'sub_coach',
  start: now - 10 * DAY,
  end,
  paid: 1000,
  payments: [{ pi: `pi_${id}`, refunded: false }],
  ...overrides
})
const subscription = (id = 'sub_coach', overrides = {}) => ({
  id,
  customer: 'cus_coach',
  status: 'active',
  created: now - 100 * DAY,
  livemode: true,
  cancel_at_period_end: false,
  items: { data: [{ current_period_end: end, price: { id: 'price_1', product: 'prod_1' } }] },
  ...overrides
})
const row = (overrides = {}) => ({
  provider: 'STRIPE',
  externalId: 'sub_coach',
  productId: 'prod_1',
  tier: 'PRO',
  status: 'ACTIVE',
  rawStatus: 'active',
  entitlementEnd: at(end),
  lastEventAt: at(now - 10 * DAY),
  ...overrides
})

async function deliver(type: string, object: Record<string, unknown>, created = now + 1) {
  vi.mocked(stripe.webhooks.constructEvent).mockReturnValue({
    id: `evt_${type}`,
    type,
    created,
    data: { object: { customer: 'cus_coach', ...object } }
  } as any)
  const handler = (await import('../../../../../server/api/stripe/webhook.post')).default
  return handler({} as any)
}
const update = (overrides = {}) => {
  subscriptions.sub_coach = subscription('sub_coach', overrides)
  return deliver('customer.subscription.updated', subscriptions.sub_coach, now + 60)
}
/** Refund every payment of an invoice in Stripe and deliver the event of the last one. */
const refund = (id: string) => {
  const target = invoices.find((item) => item.id === id)!
  target.payments.forEach((payment) => (payment.refunded = true))
  return deliver('charge.refunded', {
    id: 'ch_1',
    refunded: true,
    payment_intent: target.payments.at(-1)!.pi
  })
}
const tier = () => db.users[0]!.subscriptionTier

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  invoices = [invoice('current')]
  subscriptions = { sub_coach: subscription() }
  vi.mocked(stripe.subscriptions.retrieve).mockImplementation(
    (async (id: string) => subscriptions[id]) as any
  )
  vi.mocked(stripe.subscriptions.list).mockImplementation((async () => ({
    data: Object.values(subscriptions)
  })) as any)
  vi.mocked(stripe.invoices.list).mockImplementation((async (params: any) => ({
    data: invoices
      .filter((i) => i.sub === params.subscription && (i.status ?? 'paid') === params.status)
      .map((i) => ({
        id: i.id,
        amount_paid: i.paid,
        lines: { data: [{ period: { start: i.start, end: i.end } }] }
      }))
  })) as any)
  vi.mocked(stripe.invoicePayments.list).mockImplementation((async (params: any) => ({
    data: invoices.flatMap((i) =>
      i.payments
        .filter((p) =>
          params.invoice ? i.id === params.invoice : p.pi === params.payment.payment_intent
        )
        .map((p) => ({
          invoice: {
            id: i.id,
            parent: i.sub ? { subscription_details: { subscription: i.sub } } : null
          },
          payment: {
            type: 'payment_intent',
            payment_intent: { id: p.pi, latest_charge: { refunded: p.refunded } }
          }
        }))
    )
  })) as any)
  db.seed(
    {
      id: 'user_coach',
      stripeCustomerId: 'cus_coach',
      stripeSubscriptionId: 'sub_coach',
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE',
      subscriptionPeriodEnd: at(end),
      subscriptionStartedAt: at(now - 100 * DAY)
    },
    [row()]
  )
})

describe('charge.refunded', () => {
  it('ends the plan when the current payment is refunded in full', async () => {
    await refund('current')

    expect(db.users[0]).toMatchObject({
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null
    })
    expect(db.rows[0]!.status).toBe('REVOKED')
  })

  it.each([{ cancel_at_period_end: true }, { cancel_at_period_end: false }])(
    'stays without access after a later subscription update: %o',
    async (change) => {
      await refund('current')
      await update(change)
      expect(tier()).toBe('FREE')
    }
  )

  it('ends the plan when a newer subscription update was handled first', async () => {
    db.rows[0]!.lastEventAt = at(now - 1)
    invoices[0]!.payments[0]!.refunded = true
    await deliver(
      'charge.refunded',
      { id: 'ch_1', refunded: true, payment_intent: 'pi_current' },
      now - 60
    )
    expect(tier()).toBe('FREE')
  })

  it('stays without access when an update was read before the refund was stored', async () => {
    let release = () => {}
    const blocked = new Promise<void>((resolve) => (release = resolve))
    const { resolveSubscriptionTier } =
      await import('../../../../../server/utils/subscription-tier')
    const findOther = vi.mocked(db.prisma.user.findMany)
    const original = findOther.getMockImplementation() as any
    findOther.mockImplementationOnce(async (args: any) => {
      await blocked
      return original(args)
    })
    const pending = update({ cancel_at_period_end: true })
    await vi.waitFor(() => expect(findOther).toHaveBeenCalled())
    expect(resolveSubscriptionTier).toHaveBeenCalled()
    await refund('current')
    release()
    await pending
    expect(tier()).toBe('FREE')
  })

  it.each([
    ['later', now + 60],
    ['in the same second', now],
    ['with an earlier time', now - 60]
  ])('holds when the purchase is recorded only afterwards, %s', async (_name, created) => {
    db.seed({ id: 'user_coach', stripeCustomerId: 'cus_coach' })
    await refund('current')
    expect(db.rows[0]!.status).toBe('REVOKED')

    await deliver('customer.subscription.created', subscriptions.sub_coach, created)
    expect(tier()).toBe('FREE')
  })

  it('leaves the plan alone after a partial refund', async () => {
    await deliver('charge.refunded', {
      id: 'ch_1',
      refunded: false,
      amount_refunded: 500,
      payment_intent: 'pi_current'
    })
    expect(tier()).toBe('PRO')
    expect(stripe.invoicePayments.list).not.toHaveBeenCalled()
  })

  it('leaves the plan alone after a refund of an older invoice', async () => {
    invoices.push(invoice('older', { start: now - 40 * DAY, end: now - 10 * DAY }))
    await refund('older')
    expect(tier()).toBe('PRO')
  })

  it('needs every payment of the period to be refunded', async () => {
    invoices.push(invoice('upgrade', { start: now - DAY }))
    await refund('upgrade')
    expect(tier()).toBe('PRO')
    await refund('current')
    expect(tier()).toBe('FREE')
  })

  it.each([
    ['another subscription', 'sub_other_app'],
    ['a single purchase', null]
  ])('ignores a refund for %s of the shared account', async (_name, sub) => {
    const items = { data: [{ price: { id: 'price_other', product: 'prod_other' } }] }
    subscriptions.sub_other_app = subscription('sub_other_app', { items })
    const { resolveSubscriptionTier } =
      await import('../../../../../server/utils/subscription-tier')
    vi.mocked(resolveSubscriptionTier).mockImplementation((async (item: any) => {
      if (item.price.id === 'price_other') throw new Error('Unknown product')
      return 'PRO'
    }) as any)
    invoices.push(invoice('other', { sub }))
    await refund('other')
    expect(tier()).toBe('PRO')
    expect(db.rows).toHaveLength(1)
  })

  it('keeps access through another paid subscription', async () => {
    db.rows.push({ userId: 'user_coach', ...row({ externalId: 'sub_second', tier: 'SUPPORTER' }) })
    await refund('current')
    expect(tier()).toBe('SUPPORTER')
  })

  it('keeps access through a paid subscription that only Stripe knows of', async () => {
    subscriptions.sub_second = subscription('sub_second')
    await refund('current')
    expect(tier()).toBe('PRO')
    expect(db.rows.map((item) => item.status)).toEqual(['REVOKED', 'ACTIVE'])
  })

  it('does not return access of a refunded subscription when another one ends', async () => {
    await refund('current')
    db.rows.push({ userId: 'user_coach', ...row({ externalId: 'sub_second' }) })
    await deliver('customer.subscription.deleted', subscription('sub_second'), now + 60)
    expect(tier()).toBe('FREE')
  })

  it('returns access with the next payment, not with the renewal alone', async () => {
    await refund('current')
    // The next period starts.
    invoices[0]!.end = now - 1
    invoices.push(invoice('next', { start: now - 1, end: now + 30 * DAY, status: 'draft' }))
    await update()
    expect(tier()).toBe('FREE')

    invoices[1]!.status = 'paid'
    await deliver('invoice.payment_succeeded', { id: 'next', billing_reason: 'subscription_cycle' })
    expect(db.users[0]).toMatchObject({ subscriptionTier: 'PRO', subscriptionStatus: 'ACTIVE' })
    expect(db.rows[0]!.rawStatus).toBe('active')
  })

  it('holds in a sync, which reports no difference, until a payment is found', async () => {
    await refund('current')
    const sync = async () => {
      const state = toStripeProviderState(subscription() as any, 'PRO')
      const held = await applyRefundHold(stripe, state)
      const preview = previewStripeSubscription(db.users[0] as any, db.rows as any, held.state)
      const time = at(now + 120)
      await recordStripeSubscription('user_coach', held.state, time, [], held.paymentSettled)
      return preview.hasMismatch
    }
    expect(await sync()).toBe(false)
    expect(tier()).toBe('FREE')

    invoices.push(invoice('again'))
    expect(await sync()).toBe(true)
    expect(tier()).toBe('PRO')
  })

  it('transitions a refunded Stripe subscription to EXPIRED when it is deleted', async () => {
    await refund('current')
    expect(db.rows[0]).toMatchObject({ status: 'REVOKED', rawStatus: STRIPE_REFUNDED_STATUS })

    await deliver(
      'customer.subscription.deleted',
      subscription('sub_coach', { status: 'canceled' }),
      now + 60
    )

    expect(db.rows[0]).toMatchObject({ status: 'EXPIRED', rawStatus: 'canceled' })
    expect(tier()).toBe('FREE')
  })
})

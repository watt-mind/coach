import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { stripe } from '../../../../../server/utils/stripe'
import { getServerSession } from '../../../../../server/utils/session'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({ stripeProProductId: 'prod_pro' }) }))

vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    providerSubscription: { findFirst: vi.fn(async () => null) }
  }
}))

vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: { subscriptions: { retrieve: vi.fn() }, invoices: { createPreview: vi.fn() } }
}))

describe('GET /api/stripe/subscription period end', () => {
  const itemEnd = 1793601449
  const rootEnd = 1790000000

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user_coach' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      stripeSubscriptionId: 'sub_coach'
    } as any)
  })

  it.each([
    ['item-only', itemEnd, undefined, itemEnd],
    ['root-only', undefined, rootEnd, rootEnd],
    ['conflicting', itemEnd, rootEnd, itemEnd],
    ['absent', undefined, undefined, null]
  ])('returns the %s period', async (_name, item, root, expected) => {
    vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue({
      current_period_end: root,
      items: { data: [{ current_period_end: item, price: { id: 'price_coach' } }] }
    } as any)
    const handler = (await import('../../../../../server/api/stripe/subscription.get')).default

    await expect(handler({} as any)).resolves.toMatchObject({
      currentPeriodEnd: expected ? new Date(expected * 1000).toISOString() : null
    })
  })

  it.each([
    [itemEnd, true],
    [null, false]
  ])('reports a cancellation by date (%s)', async (cancelAt, expected) => {
    vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue({
      cancel_at_period_end: false,
      cancel_at: cancelAt,
      items: { data: [{ current_period_end: itemEnd, price: { id: 'price_coach' } }] }
    } as any)
    const handler = (await import('../../../../../server/api/stripe/subscription.get')).default

    await expect(handler({} as any)).resolves.toMatchObject({ cancelAtPeriodEnd: expected })
  })

  it.each([
    ['active', 'PRO'],
    ['past_due', 'PRO'],
    ['canceled', null],
    ['incomplete', null]
  ])('gives the plan of a subscription that is %s', async (status, tier) => {
    vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue({
      status,
      items: { data: [{ price: { id: 'price_coach', product: 'prod_pro' } }] }
    } as any)
    const handler = (await import('../../../../../server/api/stripe/subscription.get')).default

    await expect(handler({} as any)).resolves.toMatchObject({ priceId: 'price_coach', tier })
  })

  it('rejects subscription reads and syncs while acting as an athlete', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'athlete_1', isCoaching: true }
    } as any)
    const getHandler = (await import('../../../../../server/api/stripe/subscription.get')).default
    const syncHandler = (await import('../../../../../server/api/stripe/sync.post')).default

    await expect(getHandler({} as any)).rejects.toMatchObject({ statusCode: 403 })
    await expect(syncHandler({} as any)).rejects.toMatchObject({ statusCode: 403 })
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled()
  })
})

describe('GET /api/stripe/subscription next payment', () => {
  const read = async (fields: Record<string, unknown> = {}) => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user_coach' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ stripeSubscriptionId: 'sub_1' } as any)
    vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue({
      id: 'sub_1',
      status: 'active',
      items: { data: [{ price: { id: 'price_1', unit_amount: 1000, currency: 'eur' } }] },
      ...fields
    } as any)
    const handler = (await import('../../../../../server/api/stripe/subscription.get')).default
    return handler({} as any)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(stripe.invoices.createPreview).mockResolvedValue({ amount_due: 750 } as any)
  })

  it('is what the next invoice charges with its discount', async () => {
    await expect(read()).resolves.toMatchObject({ amount: 10, nextPayment: 7.5 })
    expect(stripe.invoices.createPreview).toHaveBeenCalledWith({ subscription: 'sub_1' })
  })

  it.each([[{ cancel_at_period_end: true }], [{ status: 'past_due' }], [{ status: 'canceled' }]])(
    'is not asked for with %o',
    async (fields) => {
      await expect(read(fields)).resolves.toMatchObject({ amount: 10, nextPayment: null })
      expect(stripe.invoices.createPreview).not.toHaveBeenCalled()
    }
  )

  it('leaves the price in place when Stripe has no preview', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(stripe.invoices.createPreview).mockRejectedValue(new Error('no invoice'))
    await expect(read()).resolves.toMatchObject({ amount: 10, nextPayment: null })
  })
})

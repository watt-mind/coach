import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { stripe } from '../../../../../server/utils/stripe'
import { getServerSession } from '../../../../../server/utils/session'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({}) }))

vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn(), update: vi.fn() } }
}))

vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    subscriptions: { list: vi.fn() },
    subscriptionSchedules: { list: vi.fn() }
  }
}))

vi.mock('../../../../../server/utils/subscription-tier', () => ({
  getPriceProductId: vi.fn(() => 'prod_1'),
  resolveSubscriptionTier: vi.fn(async () => 'PRO')
}))

vi.mock('../../../../../server/utils/stripe-customer', () => ({
  ensureStripeCustomerForUser: vi.fn(async () => ({
    customerId: 'cus_coach',
    source: 'existing'
  }))
}))

const sync = async () => {
  const handler = (await import('../../../../../server/api/stripe/sync.post')).default
  return handler({} as any)
}

describe('POST /api/stripe/sync period end', () => {
  const itemEnd = 1793601449
  const rootEnd = 1790000000

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user_coach' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user_coach',
      subscriptionStatus: 'ACTIVE'
    } as any)
    vi.mocked(stripe.subscriptionSchedules.list).mockResolvedValue({ data: [] } as any)
  })

  it.each([
    ['item-only', itemEnd, undefined, itemEnd],
    ['root-only', undefined, rootEnd, rootEnd],
    ['conflicting', itemEnd, rootEnd, itemEnd],
    ['absent', undefined, undefined, null]
  ])('writes the %s period to the user', async (_name, item, root, expected) => {
    vi.mocked(stripe.subscriptions.list).mockResolvedValue({
      data: [
        {
          id: 'sub_coach',
          status: 'active',
          created: 1780000000,
          cancel_at_period_end: false,
          current_period_end: root,
          items: { data: [{ current_period_end: item, price: { id: 'price_coach' } }] }
        }
      ]
    } as any)

    await sync()

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subscriptionPeriodEnd: expected ? new Date(expected * 1000) : null
        })
      })
    )
  })

  it.each([
    ['past_due', new Date(itemEnd * 1000)],
    ['incomplete', null]
  ])('stores the end of paid access for a %s subscription', async (status, expected) => {
    vi.mocked(stripe.subscriptions.list).mockResolvedValue({
      data: [
        {
          id: 'sub_coach',
          status,
          created: 1780000000,
          cancel_at_period_end: false,
          items: { data: [{ current_period_end: itemEnd, price: { id: 'price_coach' } }] }
        }
      ]
    } as any)

    await sync()

    expect(vi.mocked(prisma.user.update).mock.calls[0]![0].data).toMatchObject({
      subscriptionStatus: 'PAST_DUE',
      subscriptionPeriodEnd: expected
    })
  })

  it('requires an authenticated session', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null as any)

    await expect(sync()).rejects.toMatchObject({ statusCode: 401 })
    expect(prisma.user.update).not.toHaveBeenCalled()
  })
})

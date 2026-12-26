import { beforeEach, expect, it, vi } from 'vitest'
import { getServerSession } from '../../../../../server/utils/session'

const { retrieve, createPreview, resolveTier } = vi.hoisted(() => ({
  retrieve: vi.fn(),
  createPreview: vi.fn(),
  resolveTier: vi.fn()
}))
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => (globalThis as any).useRuntimeConfig()
}))
vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn(async () => ({ stripeSubscriptionId: 'sub_1' })) } }
}))
vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: { subscriptions: { retrieve }, invoices: { createPreview } }
}))
vi.mock('../../../../../server/utils/subscription-tier', () => ({
  resolveSubscriptionTier: resolveTier
}))
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.stubGlobal('useRuntimeConfig', () => ({
  public: { stripeProAnnualPriceId: 'price_annual', stripeProMonthlyPriceId: 'price_monthly' }
}))
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

const preview = async (priceId = 'price_monthly') => {
  const { default: handler } =
    await import('../../../../../server/api/stripe/change-plan-preview.get')
  return (handler as any)({ query: { priceId } })
}
const now = () => Math.floor(Date.now() / 1000)
const line = (start: number) => ({ period: { start } })
const proration = (start: number) => ({
  ...line(start),
  parent: { subscription_item_details: { proration: true } }
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
  resolveTier.mockReset().mockResolvedValueOnce('SUPPORTER').mockResolvedValueOnce('PRO')
  retrieve.mockResolvedValue({
    id: 'sub_1',
    status: 'active',
    items: {
      data: [{ id: 'si_1', price: { id: 'price_supporter', recurring: { interval: 'month' } } }]
    }
  })
  createPreview.mockImplementation(async ({ subscription_details: details }: any) => ({
    amount_due: 435,
    currency: 'eur',
    lines: {
      data: [proration(details.proration_date), line(details.proration_date + 5)],
      has_more: false
    }
  }))
})

it('names the charge of an upgrade, calculated like the change itself', async () => {
  const result = await preview()

  expect(result).toEqual({
    amount: 4.35,
    currency: 'eur',
    prorationDate: expect.any(Number),
    currentPriceId: 'price_supporter'
  })
  expect(createPreview).toHaveBeenCalledWith({
    subscription: 'sub_1',
    subscription_details: {
      items: [{ id: 'si_1', price: 'price_monthly' }],
      proration_behavior: 'always_invoice',
      proration_date: result.prorationDate
    }
  })
})

it('names nothing for a change that is not charged now', async () => {
  resolveTier.mockReset().mockResolvedValue('PRO')
  await expect(preview()).resolves.toBeNull()
  expect(createPreview).not.toHaveBeenCalled()
})

it.each([30, 86_400])('names nothing with an open credit from a change %s s ago', async (age) => {
  createPreview.mockResolvedValueOnce({
    amount_due: 120,
    currency: 'eur',
    lines: { data: [line(now()), proration(now() - age)], has_more: false }
  })
  await expect(preview()).resolves.toBeNull()
})

it('names nothing for a subscription that ends', async () => {
  retrieve.mockResolvedValueOnce({
    id: 'sub_1',
    status: 'active',
    cancel_at_period_end: true,
    items: {
      data: [{ id: 'si_1', price: { id: 'price_supporter', recurring: { interval: 'month' } } }]
    }
  })
  await expect(preview()).resolves.toBeNull()
  expect(createPreview).not.toHaveBeenCalled()
})

it('names nothing when the amount covers a later renewal, or Stripe fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  createPreview.mockResolvedValueOnce({
    amount_due: 2435,
    currency: 'eur',
    lines: { data: [line(now()), line(now() + 86_400)], has_more: false }
  })
  await expect(preview()).resolves.toBeNull()

  resolveTier.mockResolvedValueOnce('SUPPORTER').mockResolvedValueOnce('PRO')
  createPreview.mockRejectedValueOnce(new Error('timeout'))
  await expect(preview()).resolves.toBeNull()
})

it('refuses a coach who acts as an athlete, and prices that are not published', async () => {
  await expect(preview('price_other')).rejects.toMatchObject({ statusCode: 400 })
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'a', isCoaching: true } } as any)
  await expect(preview()).rejects.toMatchObject({ statusCode: 403 })
  expect(retrieve).not.toHaveBeenCalled()
})

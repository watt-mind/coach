import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'
import { stripe } from '../../../../../server/utils/stripe'
import { ensureStripeCustomerForUser } from '../../../../../server/utils/stripe-customer'
import { assertNoActiveStoreSubscription } from '../../../../../server/utils/provider-subscriptions'

/** Matches handler fallback + tests/unit/setup.ts default. */
const SITE = 'http://localhost:3099'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})

const config = vi.hoisted(() => ({
  public: { siteUrl: 'http://localhost:3099', stripeProMonthlyPriceId: 'price_1' } as Record<
    string,
    string
  >
}))
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    checkout: {
      sessions: {
        create: vi.fn()
      }
    }
  }
}))

vi.mock('../../../../../server/utils/stripe-customer', () => ({
  ensureStripeCustomerForUser: vi.fn()
}))

vi.mock('../../../../../server/utils/provider-subscriptions', () => ({
  assertNoActiveStoreSubscription: vi.fn()
}))

const getHandler = async () =>
  (await import('../../../../../server/api/stripe/checkout-session.post')).default

describe('POST /api/stripe/checkout-session redirect allowlist', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      email: 'a@example.com',
      name: 'Athlete',
      stripeCustomerId: 'cus_1'
    } as any)
    vi.mocked(assertNoActiveStoreSubscription).mockResolvedValue(undefined as any)
    vi.mocked(ensureStripeCustomerForUser).mockResolvedValue({ customerId: 'cus_1' } as any)
    vi.mocked(stripe.checkout.sessions.create).mockResolvedValue({
      id: 'cs_test_1',
      url: 'https://checkout.stripe.com/pay/cs_test_1'
    } as any)
  })

  it('rejects cross-origin successUrl with 400 and never calls Stripe', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        body: {
          priceId: 'price_1',
          successUrl: 'https://evil.example/phish',
          cancelUrl: `${SITE}/settings/billing?canceled=true`
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/same-origin|Invalid redirect/i)
    })

    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('rejects cross-origin cancelUrl with 400', async () => {
    const handler = await getHandler()

    await expect(
      handler({
        body: {
          priceId: 'price_1',
          successUrl: `${SITE}/settings/billing?success=true`,
          cancelUrl: 'https://evil.example/phish'
        }
      } as any)
    ).rejects.toMatchObject({ statusCode: 400 })

    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('uses default same-origin URLs when omitted', async () => {
    const handler = await getHandler()

    await handler({
      body: { priceId: 'price_1' }
    } as any)

    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: `${SITE}/settings/billing?success=true`,
        cancel_url: `${SITE}/settings/billing?canceled=true`
      })
    )
  })

  it('accepts same-origin absolute redirect URLs', async () => {
    const handler = await getHandler()

    await handler({
      body: {
        priceId: 'price_1',
        successUrl: `${SITE}/settings/billing?success=true`,
        cancelUrl: `${SITE}/pricing?canceled=true`
      }
    } as any)

    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: `${SITE}/settings/billing?success=true`,
        cancel_url: `${SITE}/pricing?canceled=true`
      })
    )
  })

  it('rejects a coaching session before the body, database or Stripe are used', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'athlete-1', isCoaching: true, originalUserId: 'coach-1' }
    } as any)
    const readBody = vi.fn()
    vi.stubGlobal('readBody', readBody)

    try {
      const handler = await getHandler()
      await expect(handler({} as any)).rejects.toMatchObject({
        statusCode: 403,
        message: 'Billing is not available while acting as an athlete'
      })
      expect(readBody).not.toHaveBeenCalled()
      expect(prisma.user.findUnique).not.toHaveBeenCalled()
      expect(assertNoActiveStoreSubscription).not.toHaveBeenCalled()
      expect(ensureStripeCustomerForUser).not.toHaveBeenCalled()
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
    } finally {
      vi.stubGlobal('readBody', async (event: any) => event.body)
    }
  })

  it('still opens a checkout while an admin impersonates a user', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'user-1', isImpersonating: true, originalUserId: 'admin-1' }
    } as any)
    const handler = await getHandler()

    await handler({ body: { priceId: 'price_1' } } as any)

    expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['another price', 'price_old', config.public],
    ['an empty price', '', { ...config.public, stripeProAnnualPriceId: '' }],
    ['any price while none is configured', 'price_1', { siteUrl: SITE }]
  ])('refuses %s before any database or Stripe call', async (_name, priceId, publicConfig) => {
    const original = config.public
    config.public = publicConfig as Record<string, string>
    try {
      const handler = await getHandler()
      await expect(handler({ body: { priceId } } as any)).rejects.toMatchObject({ statusCode: 400 })
    } finally {
      config.public = original
    }

    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(ensureStripeCustomerForUser).not.toHaveBeenCalled()
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })
})

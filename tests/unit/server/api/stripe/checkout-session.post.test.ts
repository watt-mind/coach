import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
    $transaction: vi.fn(),
    user: {
      findUnique: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: {
    checkout: {
      sessions: {
        create: vi.fn(),
        list: vi.fn(),
        expire: vi.fn(),
        retrieve: vi.fn()
      }
    },
    subscriptions: { list: vi.fn(), retrieve: vi.fn() }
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

/** Users whose checkout lock is held, as the database would see it for all processes. */
const locks = new Set<string>()
/** Statements that fail after the lock was taken, as after a transaction timeout. */
let lockLost = false

function mockCheckoutLock() {
  locks.clear()
  lockLost = false
  vi.mocked(prisma.$transaction).mockImplementation((async (run: any) => {
    let held: string | undefined
    const $queryRaw = async (sql: TemplateStringsArray, key?: string) => {
      if (!sql.join('').includes('pg_try_advisory_xact_lock')) {
        if (lockLost) throw new Error('Transaction already closed')
        return []
      }
      if (locks.has(key!)) return [{ locked: false }]
      locks.add((held = key!))
      return [{ locked: true }]
    }
    try {
      return await run({ $queryRaw, user: prisma.user })
    } finally {
      if (held) locks.delete(held)
    }
  }) as any)
}

describe('POST /api/stripe/checkout-session redirect allowlist', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCheckoutLock()
    vi.mocked(stripe.checkout.sessions.list).mockResolvedValue({ data: [] } as any)
    vi.mocked(stripe.subscriptions.list).mockResolvedValue({ data: [] } as any)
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
      }),
      expect.anything()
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
      }),
      expect.anything()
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

describe('POST /api/stripe/checkout-session duplicate subscriptions (CW-780)', () => {
  type Session = { id: string; customer: string; status: string; [key: string]: any }
  let sessions: Session[]
  let subscriptions: { id: string; customer: string; status: string }[]
  let users: Record<string, any>
  let publicConfig: Record<string, string>

  const open = () => sessions.filter((item) => item.status === 'open')
  const complete = (session: Session, status = 'active') => {
    const id = `sub_${session.id}`
    Object.assign(session, { status: 'complete', subscription: id })
    subscriptions.push({ id, customer: session.customer, status })
  }
  const checkout = async (priceId = 'price_1', userId = 'user-1', body = {}) => {
    vi.mocked(getServerSession).mockResolvedValueOnce({ user: { id: userId } } as any)
    return (await getHandler())({ body: { priceId, ...body } } as any)
  }
  const missing = () => Object.assign(new Error('No such object'), { code: 'resource_missing' })

  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers({ now: new Date('2026-12-23T12:00:00Z') })
    mockCheckoutLock()
    publicConfig = config.public
    config.public = { ...publicConfig, stripeProAnnualPriceId: 'price_2' }
    sessions = []
    subscriptions = []
    users = {
      'user-1': { id: 'user-1', email: 'a@example.com', stripeCustomerId: 'cus_1' },
      'user-2': { id: 'user-2', email: 'b@example.com', stripeCustomerId: 'cus_2' }
    }
    vi.mocked(prisma.user.findUnique).mockImplementation((async ({ where }: any) => {
      return users[where.id]
    }) as any)
    vi.mocked(ensureStripeCustomerForUser).mockImplementation((async (user: any) => ({
      customerId: user.stripeCustomerId
    })) as any)

    const replies = new Map<string, { params: string; session: Session }>()
    const api = stripe.checkout.sessions
    vi.mocked(api.create).mockImplementation((async (params: any, { idempotencyKey }: any) => {
      const earlier = replies.get(idempotencyKey)
      if (earlier) {
        if (earlier.params === JSON.stringify(params)) return { ...earlier.session }
        throw Object.assign(new Error('Keys differ'), { type: 'StripeIdempotencyError' })
      }
      const id = `cs_${sessions.length + 1}`
      const session = { ...params, id, status: 'open', url: `https://checkout.stripe.com/${id}` }
      sessions.unshift(session)
      replies.set(idempotencyKey, { params: JSON.stringify(params), session })
      return { ...session }
    }) as any)
    vi.mocked(api.list).mockImplementation((async ({ customer }: any) => ({
      data: sessions.filter((item) => item.customer === customer).map((item) => ({ ...item }))
    })) as any)
    vi.mocked(api.retrieve).mockImplementation((async (id: string) =>
      sessions.find((item) => item.id === id)) as any)
    vi.mocked(api.expire).mockImplementation((async (id: string) => {
      const session = sessions.find((item) => item.id === id)!
      if (session.status !== 'open') throw new Error('Only open sessions can be expired')
      session.status = 'expired'
    }) as any)
    vi.mocked(stripe.subscriptions.list).mockImplementation((async ({ customer }: any) => ({
      data: subscriptions.filter((s) => s.customer === customer && s.status !== 'canceled')
    })) as any)
    vi.mocked(stripe.subscriptions.retrieve).mockImplementation((async (id: string) => {
      const subscription = subscriptions.find((item) => item.id === id)
      if (!subscription) throw missing()
      return subscription
    }) as any)
  })

  afterEach(() => {
    config.public = publicConfig
    vi.useRealTimers()
  })

  it.each(['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'])(
    'refuses a user with a subscription that is %s, without a stored id',
    async (status) => {
      subscriptions = [{ id: 'sub_1', customer: 'cus_1', status }]

      await expect(checkout()).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('already have a subscription')
      })
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
    }
  )

  it('refuses when the stored subscription lives on at another customer', async () => {
    users['user-1'].stripeSubscriptionId = 'sub_1'
    subscriptions = [{ id: 'sub_1', customer: 'cus_old', status: 'active' }]

    await expect(checkout()).rejects.toMatchObject({ statusCode: 409 })
  })

  it.each(['canceled', 'incomplete_expired'])(
    'lets a user subscribe again after a subscription is %s',
    async (status) => {
      users['user-1'].stripeSubscriptionId = 'sub_1'
      subscriptions = [{ id: 'sub_1', customer: 'cus_1', status }]

      await expect(checkout()).resolves.toMatchObject({ sessionId: 'cs_1' })
    }
  )

  it('ignores a stored subscription that Stripe does not know', async () => {
    users['user-1'].stripeSubscriptionId = 'sub_gone'

    await expect(checkout()).resolves.toMatchObject({ sessionId: 'cs_1' })
  })

  it('returns the open session again for the same purchase', async () => {
    const first = await checkout()
    vi.advanceTimersByTime(10 * 60 * 1000)

    await expect(checkout()).resolves.toEqual(first)
    expect(sessions).toHaveLength(1)
  })

  it.each([
    ['price', 'price_2', {}],
    ['return address', 'price_1', { successUrl: `${SITE}/pricing` }]
  ])('replaces the open session for another %s', async (_name, priceId, body) => {
    await checkout()

    await expect(checkout(priceId, 'user-1', body)).resolves.toMatchObject({ sessionId: 'cs_2' })
    expect(open().map((item) => item.id)).toEqual(['cs_2'])
  })

  it.each(['price_1', 'price_2'])(
    'opens one session for parallel requests (second price %s)',
    async (secondPrice) => {
      const results = await Promise.allSettled([checkout('price_1'), checkout(secondPrice)])

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({
        reason: { statusCode: 409 }
      })
      expect(open()).toHaveLength(1)
    }
  )

  it.each([
    ['price_1', 'fulfilled'],
    ['price_2', 'rejected']
  ])('opens one session when the lock did not hold (second price %s)', async (price, outcome) => {
    vi.mocked(prisma.$transaction).mockImplementation((async (run: any) =>
      run({ $queryRaw: async () => [{ locked: true }], user: prisma.user })) as any)

    const results = await Promise.allSettled([checkout('price_1'), checkout(price)])

    expect(results[1]!.status).toBe(outcome)
    expect(sessions).toHaveLength(1)
  })

  it('creates nothing after the lock was lost', async () => {
    lockLost = true

    await expect(checkout()).rejects.toThrow('Transaction already closed')
    expect(sessions).toHaveLength(0)
  })

  it('serves different users at the same time', async () => {
    const results = await Promise.all([checkout(), checkout('price_1', 'user-2')])

    expect(new Set(results.map((result) => result.sessionId)).size).toBe(2)
  })

  it('limits how many checkouts of one process wait for Stripe at the same time', async () => {
    const ids = ['user-1', 'user-2', 'user-3', 'user-4']
    for (const id of ids) users[id] = { id, email: `${id}@example.com`, stripeCustomerId: id }
    let answer = () => {}
    const slow = new Promise<void>((resolve) => (answer = resolve))
    vi.mocked(ensureStripeCustomerForUser).mockImplementation((async (user: any) => {
      await slow
      return { customerId: user.stripeCustomerId }
    }) as any)

    const waiting = ids.slice(0, 3).map((id) => checkout('price_1', id))
    await expect(checkout('price_1', 'user-4')).rejects.toMatchObject({ statusCode: 503 })
    expect(prisma.$transaction).toHaveBeenCalledTimes(3)

    answer()
    await Promise.all(waiting)
    await expect(checkout('price_1', 'user-4')).resolves.toMatchObject({ sessionId: 'cs_4' })
  })

  it('does not wait long for Stripe while it holds the lock', async () => {
    await checkout()
    await checkout('price_2')

    const limits = expect.objectContaining({ timeout: 10_000, maxNetworkRetries: 1 })
    const { list, create, expire } = stripe.checkout.sessions
    expect(list).toHaveBeenCalledWith(expect.anything(), limits)
    expect(create).toHaveBeenCalledWith(expect.anything(), limits)
    expect(expire).toHaveBeenCalledWith('cs_1', {}, limits)
    expect(stripe.subscriptions.list).toHaveBeenCalledWith(expect.anything(), limits)
  })

  it('refuses another checkout after one was paid, even before the subscription is listed', async () => {
    await checkout()
    complete(sessions[0]!)
    vi.mocked(stripe.subscriptions.list).mockResolvedValue({ data: [] } as any)

    await expect(checkout('price_2')).rejects.toMatchObject({ statusCode: 409 })
    expect(sessions).toHaveLength(1)
  })

  it('refuses when the open session is paid while it is being replaced', async () => {
    await checkout()
    vi.mocked(stripe.checkout.sessions.expire).mockImplementationOnce((async () => {
      complete(sessions[0]!)
      throw new Error('Only open sessions can be expired')
    }) as any)

    await expect(checkout('price_2')).rejects.toMatchObject({ statusCode: 409 })
    expect(open()).toHaveLength(0)
  })

  it('closes open sessions of a user who already subscribed', async () => {
    await checkout()
    subscriptions.push({ id: 'sub_1', customer: 'cus_1', status: 'active' })

    await expect(checkout()).rejects.toMatchObject({ statusCode: 409 })
    expect(open()).toHaveLength(0)
  })

  it('replaces an expired session', async () => {
    await checkout()
    sessions[0]!.status = 'expired'

    await expect(checkout()).resolves.toMatchObject({ sessionId: 'cs_2' })
  })

  it('releases the lock and retries with a new key after a failed creation', async () => {
    const create = vi.mocked(stripe.checkout.sessions.create)
    create.mockRejectedValueOnce(new Error('timeout'))
    await expect(checkout()).rejects.toThrow('timeout')
    vi.advanceTimersByTime(60_000)

    await expect(checkout()).resolves.toMatchObject({ sessionId: 'cs_1' })
    const keys = create.mock.calls.map(([, options]: any) => options.idempotencyKey)
    expect(new Set(keys).size).toBe(2)
  })
})

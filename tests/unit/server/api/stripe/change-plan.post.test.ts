import { beforeEach, describe, expect, it, vi } from 'vitest'
import { impersonationCookies } from '../../../mocks/impersonation-cookies'
import { getServerSession as getBaseSession } from '#auth'
import { STRIPE_OPTIONS } from '../../../../../server/utils/stripe-checkout-lock'

const {
  findRow,
  userFindUnique,
  userUpdate,
  retrieve,
  update,
  checkRelationship,
  assertNoStore,
  resolveTier,
  queryRaw,
  transaction
} = vi.hoisted(() => ({
  findRow: vi.fn(),
  userFindUnique: vi.fn(),
  userUpdate: vi.fn(),
  retrieve: vi.fn(),
  update: vi.fn(),
  checkRelationship: vi.fn(),
  assertNoStore: vi.fn(),
  resolveTier: vi.fn(),
  queryRaw: vi.fn(),
  transaction: vi.fn()
}))

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => (globalThis as any).useRuntimeConfig()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: userFindUnique, update: userUpdate },
    providerSubscription: { findUnique: findRow },
    $transaction: transaction
  }
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { checkRelationship }
}))
vi.mock('../../../../../server/utils/stripe', () => ({
  stripe: { subscriptions: { retrieve, update } }
}))
vi.mock('../../../../../server/utils/lifetime-subscription', () => ({
  isLifetimeSubscriber: vi.fn(() => false),
  stripeBillingResetData: vi.fn(() => ({}))
}))
vi.mock('../../../../../server/utils/provider-subscriptions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  assertNoActiveStoreSubscription: assertNoStore
}))
vi.mock('../../../../../server/utils/subscription-tier', () => ({
  resolveSubscriptionTier: resolveTier
}))

const readBody = vi.fn(async (event: any) => event.body)
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('useRuntimeConfig', () => ({
  public: { stripeProAnnualPriceId: 'price_new', stripeProMonthlyPriceId: 'price_monthly' }
}))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode, data: err.data })
)

const changePlan = async (
  headers: Record<string, string> = {},
  priceId = 'price_new',
  confirmation: object = { chargeNowConfirmed: true }
) => {
  const handler = (await import('../../../../../server/api/stripe/change-plan.post')).default as any
  return handler({ body: { priceId, ...confirmation }, context: {}, node: { req: { headers } } })
}

const signInAs = (id: string, isAdmin = false) =>
  vi.mocked(getBaseSession).mockResolvedValue({ user: { id, isAdmin } } as any)

describe('POST /api/stripe/change-plan', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resolveTier.mockReset().mockResolvedValue('PRO')
    queryRaw.mockReset().mockResolvedValue([{ locked: true }])
    transaction.mockImplementation(async (run: any) => run({ $queryRaw: queryRaw }))
    signInAs('coach-1')
    checkRelationship.mockImplementation(async (_coach: string, id: string) => id === 'athlete-1')
    userFindUnique.mockImplementation(async ({ where }: any) => ({
      id: where.id,
      deactivatedAt: null,
      stripeSubscriptionId: `sub_${where.id}`
    }))
    retrieve.mockResolvedValue({ items: { data: [{ id: 'si_1' }] } })
    update.mockImplementation(async (id: string) => ({ id, latest_invoice: null }))
  })

  it.each([
    ['header', { 'x-act-as-user': 'athlete-1' }],
    ['cookie', { cookie: 'coach_wattz_act_as_user=athlete-1' }]
  ])('rejects acting as an athlete via %s before any billing work', async (_name, headers) => {
    await expect(changePlan(headers)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Billing is not available while acting as an athlete'
    })
    expect(readBody).not.toHaveBeenCalled()
    // Only the session lookups ran, never the subscription read.
    expect(userFindUnique).toHaveBeenCalledTimes(2)
    expect(userUpdate).not.toHaveBeenCalled()
    expect(assertNoStore).not.toHaveBeenCalled()
    expect(retrieve).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('refuses a second change while one is running', async () => {
    queryRaw.mockResolvedValue([{ locked: false }])
    await expect(changePlan()).rejects.toMatchObject({ statusCode: 409 })
    expect(retrieve).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('reports a change that Stripe made although the lock ended meanwhile', async () => {
    transaction.mockImplementation(async (run: any) => {
      await run({ $queryRaw: queryRaw })
      throw new Error('Transaction already closed')
    })
    await expect(changePlan()).resolves.toEqual({
      status: 'success',
      subscriptionId: 'sub_coach-1'
    })

    update.mockRejectedValueOnce(new Error('declined'))
    await expect(changePlan()).rejects.toThrow('declined')
  })

  it('charges nothing once the lock has timed out', async () => {
    queryRaw.mockResolvedValueOnce([{ locked: true }]).mockRejectedValueOnce(new Error('expired'))
    await expect(changePlan()).rejects.toThrow('expired')
    expect(update).not.toHaveBeenCalled()
  })

  it('rejects plan changes with 503 when subscriptionsEnabled is false', async () => {
    const prevConfig = (globalThis as any).useRuntimeConfig
    vi.stubGlobal('useRuntimeConfig', () => ({
      public: {
        subscriptionsEnabled: false,
        stripeProAnnualPriceId: 'price_new',
        stripeProMonthlyPriceId: 'price_monthly'
      }
    }))
    try {
      await expect(changePlan()).rejects.toMatchObject({ statusCode: 503 })
      expect(retrieve).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    } finally {
      vi.stubGlobal('useRuntimeConfig', prevConfig)
    }
  })

  it('calculates the change for the moment of the confirmed amount, and refuses an outdated one', async () => {
    const now = Math.floor(Date.now() / 1000)
    const item = (start: number) => ({
      items: { data: [{ id: 'si_1', current_period_start: start }] }
    })
    retrieve.mockResolvedValueOnce(item(now - 86_400))
    await changePlan({}, 'price_new', { chargeNowConfirmed: true, prorationDate: now - 60 })
    expect(update.mock.lastCall![1].proration_date).toBe(now - 60)

    update.mockClear()
    for (const [prorationDate, periodStart] of [
      [now - 60, now - 30],
      [now - 7_200, now - 86_400],
      [now + 600, now - 86_400]
    ] as const) {
      retrieve.mockResolvedValueOnce(item(periodStart))
      await expect(
        changePlan({}, 'price_new', { chargeNowConfirmed: true, prorationDate })
      ).rejects.toMatchObject({ statusCode: 409, data: { code: 'AMOUNT_OUTDATED' } })
    }
    expect(update).not.toHaveBeenCalled()
  })

  it('refuses an amount that was calculated from another plan', async () => {
    const now = Math.floor(Date.now() / 1000)
    retrieve.mockResolvedValue({
      items: {
        data: [{ id: 'si_1', price: { id: 'price_monthly' }, current_period_start: now - 86_400 }]
      }
    })
    const confirmation = { chargeNowConfirmed: true, prorationDate: now - 60 }

    await expect(
      changePlan({}, 'price_new', { ...confirmation, currentPriceId: 'price_supporter' })
    ).rejects.toMatchObject({ data: { code: 'AMOUNT_OUTDATED' } })
    // Also when the change from the present plan would not be charged now.
    resolveTier.mockResolvedValue('PRO')
    retrieve.mockResolvedValueOnce({
      items: {
        data: [
          {
            id: 'si_1',
            price: { id: 'price_new', recurring: { interval: 'year' } },
            current_period_start: now - 86_400
          }
        ]
      }
    })
    await expect(
      changePlan({}, 'price_monthly', { ...confirmation, currentPriceId: 'price_supporter' })
    ).rejects.toMatchObject({ data: { code: 'AMOUNT_OUTDATED' } })
    expect(update).not.toHaveBeenCalled()

    await changePlan({}, 'price_new', { ...confirmation, currentPriceId: 'price_monthly' })
    expect(update).toHaveBeenCalledOnce()
  })

  it('changes the plan of the own account', async () => {
    await expect(changePlan()).resolves.toMatchObject({ status: 'success' })
    expect(update).toHaveBeenCalledWith('sub_coach-1', expect.anything(), STRIPE_OPTIONS)
  })

  it('uses the own account when the act-as header has no active relationship', async () => {
    await changePlan({ 'x-act-as-user': 'former-athlete' })
    expect(update).toHaveBeenCalledWith('sub_coach-1', expect.anything(), STRIPE_OPTIONS)
  })

  it('keeps the present behavior for admin impersonation', async () => {
    signInAs('admin-1', true)
    await changePlan({ cookie: impersonationCookies('user-1') })
    expect(update).toHaveBeenCalledWith('sub_user-1', expect.anything(), STRIPE_OPTIONS)
  })

  it('rejects requests without a session', async () => {
    vi.mocked(getBaseSession).mockResolvedValue(null as any)
    await expect(changePlan()).rejects.toMatchObject({ statusCode: 401 })
    expect(update).not.toHaveBeenCalled()
  })

  it.each(['price_old', ''])('refuses the unpublished price "%s"', async (priceId) => {
    await expect(changePlan({}, priceId)).rejects.toMatchObject({ statusCode: 400 })
    expect(assertNoStore).not.toHaveBeenCalled()
    expect(userUpdate).not.toHaveBeenCalled()
    expect(retrieve).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('starts a checkout when the subscription is already over', async () => {
    retrieve.mockResolvedValue({
      status: 'canceled',
      cancel_at_period_end: true,
      items: { data: [{ id: 'si_1' }] }
    })

    await expect(changePlan()).resolves.toEqual({ status: 'checkout_required' })
    expect(update).not.toHaveBeenCalled()
  })

  it.each([{ cancel_at_period_end: true }, { cancel_at: 1793601449 }])(
    'asks to renew first when the plan is canceled (%o)',
    async (fields) => {
      retrieve.mockResolvedValue({ items: { data: [{ id: 'si_1' }] }, ...fields })

      await expect(changePlan()).resolves.toEqual({ status: 'renewal_required' })
      expect(update).not.toHaveBeenCalled()
    }
  )

  it('lets a subscriber on an old price change to a published one', async () => {
    retrieve.mockResolvedValue({ items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] } })

    await expect(changePlan()).resolves.toMatchObject({ status: 'success' })

    expect(update).toHaveBeenCalledWith(
      'sub_coach-1',
      expect.objectContaining({ items: [{ id: 'si_1', price: 'price_new' }] }),
      STRIPE_OPTIONS
    )
  })

  const paymentUrl = 'https://invoice.stripe.com/i/test'
  const openInvoice = { status: 'open', hosted_invoice_url: paymentUrl }

  const yearly = 'price_new'
  const monthly = 'price_monthly'

  it.each([
    ['upgrade', 'SUPPORTER', 'year', 'PRO', yearly, 'always_invoice'],
    ['upgrade to monthly', 'SUPPORTER', 'year', 'PRO', monthly, 'always_invoice'],
    ['downgrade', 'PRO', 'year', 'SUPPORTER', yearly, 'create_prorations'],
    ['monthly downgrade', 'PRO', 'month', 'SUPPORTER', monthly, 'create_prorations'],
    ['switch to yearly', 'PRO', 'month', 'PRO', yearly, 'always_invoice'],
    ['downgrade to yearly', 'PRO', 'month', 'SUPPORTER', yearly, 'always_invoice'],
    ['switch to monthly', 'PRO', 'year', 'PRO', monthly, 'create_prorations'],
    ['downgrade to monthly', 'PRO', 'year', 'SUPPORTER', monthly, 'create_prorations']
  ])('charges a %s at the right time', async (_name, from, interval, to, price, proration) => {
    resolveTier.mockResolvedValueOnce(from).mockResolvedValueOnce(to)
    retrieve.mockResolvedValue({
      items: { data: [{ id: 'si_1', price: { id: 'price_old', recurring: { interval } } }] }
    })

    await expect(changePlan({}, price)).resolves.toEqual({
      status: 'success',
      subscriptionId: 'sub_coach-1'
    })
    // The exact object: Stripe refuses other parameters with `pending_if_incomplete`.
    expect(update).toHaveBeenCalledWith(
      'sub_coach-1',
      {
        items: [{ id: 'si_1', price }],
        proration_behavior: proration,
        payment_behavior: 'pending_if_incomplete',
        expand: ['latest_invoice']
      },
      STRIPE_OPTIONS
    )
  })

  it.each([
    ['switch to yearly', 'PRO', 'month', 'PRO', yearly],
    ['downgrade to yearly', 'PRO', 'month', 'SUPPORTER', yearly],
    ['upgrade', 'SUPPORTER', 'month', 'PRO', monthly]
  ])('does not charge a %s that was not confirmed', async (_name, from, interval, to, price) => {
    retrieve.mockResolvedValue({
      items: { data: [{ id: 'si_1', price: { id: 'price_old', recurring: { interval } } }] }
    })
    for (const confirmation of [{}, { chargeNowConfirmed: false }]) {
      resolveTier.mockResolvedValueOnce(from).mockResolvedValueOnce(to)

      await expect(changePlan({}, price, confirmation)).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('Reload the page'),
        data: { code: 'CHARGE_NOT_CONFIRMED' }
      })
    }
    expect(update).not.toHaveBeenCalled()
  })

  it('needs no confirmation for a change that is not charged now', async () => {
    resolveTier.mockResolvedValueOnce('PRO').mockResolvedValueOnce('SUPPORTER')

    await expect(changePlan({}, monthly, {})).resolves.toMatchObject({ status: 'success' })
  })

  describe('from a product that is not configured', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      retrieve.mockResolvedValue({ id: 'sub_1', items: { data: [{ id: 'si_1' }] } })
      resolveTier.mockReset().mockRejectedValueOnce(new Error('Unknown Stripe product'))
    })

    it('uses the recorded tier', async () => {
      findRow.mockResolvedValue({ tier: 'SUPPORTER' })
      resolveTier.mockResolvedValueOnce('PRO')

      await expect(changePlan({}, monthly)).resolves.toMatchObject({ status: 'success' })
      expect(update).toHaveBeenCalledWith(
        'sub_coach-1',
        expect.objectContaining({ proration_behavior: 'always_invoice' }),
        STRIPE_OPTIONS
      )
    })

    it('changes nothing when it was never recorded', async () => {
      findRow.mockResolvedValue(null)
      userFindUnique.mockImplementation(async ({ where }: any) =>
        where.id ? { id: where.id, stripeSubscriptionId: 'sub_1' } : null
      )

      await expect(changePlan()).rejects.toMatchObject({ statusCode: 409 })
      expect(update).not.toHaveBeenCalled()
    })
  })

  it('refuses a target price that is not a known product', async () => {
    resolveTier.mockResolvedValueOnce('PRO').mockRejectedValueOnce(new Error('Unknown'))

    await expect(changePlan()).rejects.toThrow('Unknown')
    expect(update).not.toHaveBeenCalled()
  })

  it('returns the invoice page while the change waits for its payment', async () => {
    update.mockResolvedValue({
      id: 'sub_1',
      pending_update: { expires_at: 1 },
      latest_invoice: openInvoice
    })

    await expect(changePlan()).resolves.toEqual({
      status: 'requires_action',
      paymentUrl,
      subscriptionId: 'sub_1'
    })
  })

  it.each([null, 'in_1', { status: 'open', hosted_invoice_url: null }])(
    'reports a failed payment when there is no invoice page (%o)',
    async (latest_invoice) => {
      update.mockResolvedValue({ id: 'sub_1', pending_update: { expires_at: 1 }, latest_invoice })

      await expect(changePlan()).resolves.toMatchObject({
        status: 'payment_failed',
        message: expect.stringContaining('your current plan is unchanged')
      })
    }
  )

  it('reports success for an applied downgrade despite an older unpaid invoice', async () => {
    resolveTier.mockResolvedValueOnce('PRO').mockResolvedValueOnce('SUPPORTER')
    update.mockResolvedValue({
      id: 'sub_1',
      status: 'past_due',
      pending_update: null,
      latest_invoice: openInvoice
    })

    await expect(changePlan()).resolves.toMatchObject({ status: 'success' })
  })
})

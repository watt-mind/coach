import { beforeEach, describe, expect, it, vi } from 'vitest'
import { impersonationCookies } from '../../../mocks/impersonation-cookies'
import { getServerSession as getBaseSession } from '#auth'

const {
  userFindUnique,
  userUpdate,
  retrieve,
  update,
  checkRelationship,
  assertNoStore,
  resolveTier
} = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  userUpdate: vi.fn(),
  retrieve: vi.fn(),
  update: vi.fn(),
  checkRelationship: vi.fn(),
  assertNoStore: vi.fn(),
  resolveTier: vi.fn()
}))

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => (globalThis as any).useRuntimeConfig()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: userFindUnique, update: userUpdate } }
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
vi.mock('../../../../../server/utils/provider-subscriptions', () => ({
  assertNoActiveStoreSubscription: assertNoStore
}))
vi.mock('../../../../../server/utils/subscription-tier', () => ({
  resolveSubscriptionTier: resolveTier
}))

const readBody = vi.fn(async (event: any) => event.body)
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', readBody)
vi.stubGlobal('useRuntimeConfig', () => ({ public: { stripeProAnnualPriceId: 'price_new' } }))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

const changePlan = async (headers: Record<string, string> = {}, priceId = 'price_new') => {
  const handler = (await import('../../../../../server/api/stripe/change-plan.post')).default as any
  return handler({ body: { priceId }, context: {}, node: { req: { headers } } })
}

const signInAs = (id: string, isAdmin = false) =>
  vi.mocked(getBaseSession).mockResolvedValue({ user: { id, isAdmin } } as any)

describe('POST /api/stripe/change-plan', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resolveTier.mockReset().mockResolvedValue('PRO')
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

  it('changes the plan of the own account', async () => {
    await expect(changePlan()).resolves.toMatchObject({ status: 'success' })
    expect(update).toHaveBeenCalledWith('sub_coach-1', expect.anything())
  })

  it('uses the own account when the act-as header has no active relationship', async () => {
    await changePlan({ 'x-act-as-user': 'former-athlete' })
    expect(update).toHaveBeenCalledWith('sub_coach-1', expect.anything())
  })

  it('keeps the present behavior for admin impersonation', async () => {
    signInAs('admin-1', true)
    await changePlan({ cookie: impersonationCookies('user-1') })
    expect(update).toHaveBeenCalledWith('sub_user-1', expect.anything())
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
      expect.objectContaining({ items: [{ id: 'si_1', price: 'price_new' }] })
    )
  })

  const paymentUrl = 'https://invoice.stripe.com/i/test'
  const openInvoice = { status: 'open', hosted_invoice_url: paymentUrl }

  it.each([
    ['upgrade', 'SUPPORTER', 'PRO', 'always_invoice'],
    ['downgrade', 'PRO', 'SUPPORTER', 'create_prorations'],
    ['interval switch', 'PRO', 'PRO', 'create_prorations']
  ])('keeps the old price until an %s is paid', async (_name, from, to, proration_behavior) => {
    resolveTier.mockResolvedValueOnce(from).mockResolvedValueOnce(to)

    await expect(changePlan()).resolves.toEqual({
      status: 'success',
      subscriptionId: 'sub_coach-1'
    })
    // The exact object: Stripe refuses other parameters with `pending_if_incomplete`.
    expect(update).toHaveBeenCalledWith('sub_coach-1', {
      items: [{ id: 'si_1', price: 'price_new' }],
      proration_behavior,
      payment_behavior: 'pending_if_incomplete',
      expand: ['latest_invoice']
    })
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

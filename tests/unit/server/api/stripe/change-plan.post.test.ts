import { beforeEach, describe, expect, it, vi } from 'vitest'
import { impersonationCookies } from '../../../mocks/impersonation-cookies'
import { getServerSession as getBaseSession } from '#auth'

const { userFindUnique, userUpdate, retrieve, update, checkRelationship, assertNoStore } =
  vi.hoisted(() => ({
    userFindUnique: vi.fn(),
    userUpdate: vi.fn(),
    retrieve: vi.fn(),
    update: vi.fn(),
    checkRelationship: vi.fn(),
    assertNoStore: vi.fn()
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
  resolveSubscriptionTier: vi.fn(async () => 'PRO')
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
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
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
  isLifetimeSubscriber: vi.fn(() => false)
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
vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }))
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

const changePlan = async (headers: Record<string, string> = {}) => {
  const handler = (await import('../../../../../server/api/stripe/change-plan.post')).default as any
  return handler({ body: { priceId: 'price_new' }, context: {}, node: { req: { headers } } })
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

  it('keeps the current plan and starts checkout for a subscription Stripe does not know', async () => {
    retrieve.mockRejectedValue(
      Object.assign(new Error('No such subscription'), { code: 'resource_missing' })
    )
    await expect(changePlan()).resolves.toEqual({ status: 'checkout_required' })
    expect(userUpdate).not.toHaveBeenCalled()
  })

  it('uses the own account when the act-as header has no active relationship', async () => {
    await changePlan({ 'x-act-as-user': 'former-athlete' })
    expect(update).toHaveBeenCalledWith('sub_coach-1', expect.anything())
  })

  it('keeps the present behavior for admin impersonation', async () => {
    signInAs('admin-1', true)
    await changePlan({ cookie: 'auth.impersonated_user_id=user-1' })
    expect(update).toHaveBeenCalledWith('sub_user-1', expect.anything())
  })

  it('rejects requests without a session', async () => {
    vi.mocked(getBaseSession).mockResolvedValue(null as any)
    await expect(changePlan()).rejects.toMatchObject({ statusCode: 401 })
    expect(update).not.toHaveBeenCalled()
  })
})

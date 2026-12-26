import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getServerSession, findUnique, getActivePromotionalGrant } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  findUnique: vi.fn(),
  getActivePromotionalGrant: vi.fn()
}))

vi.mock('../../../../../server/utils/session', () => ({ getServerSession }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique },
    coachingRelationship: { count: vi.fn(async () => 0) },
    coachingRequest: { count: vi.fn(async () => 0) }
  }
}))
vi.mock('../../../../../server/utils/partner-campaigns', () => ({ getActivePromotionalGrant }))
vi.mock('../../../../../server/utils/entitlements', () => ({
  getUserEntitlements: vi.fn(() => ({
    tier: 'PRO',
    autoSync: true,
    autoAnalysis: true,
    aiModel: 'pro',
    priorityProcessing: true,
    proactivity: true
  }))
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

describe('GET /api/user/me', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getActivePromotionalGrant.mockResolvedValue(null)
  })

  it('includes pending subscription change fields in the response', async () => {
    const pendingEnd = new Date('2027-01-15T00:00:00.000Z')
    getServerSession.mockResolvedValue({ user: { id: 'user-1', isCoaching: false } })
    findUnique.mockImplementation(async ({ select }: any) => {
      const full: Record<string, unknown> = {
        id: 'user-1',
        email: 'athlete@example.com',
        name: 'Athlete',
        image: null,
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        subscriptionTier: 'PRO',
        subscriptionStatus: 'ACTIVE',
        subscriptionPeriodEnd: pendingEnd,
        pendingSubscriptionTier: 'SUPPORTER',
        pendingSubscriptionPeriodEnd: pendingEnd,
        trialEndsAt: null,
        shareRewardClaimedAt: null,
        shareRewardDaysGranted: 0,
        nutritionTrackingEnabled: true,
        dashboardSettings: null,
        isAdmin: false,
        language: 'English',
        uiLanguage: 'en'
      }
      return Object.fromEntries(Object.keys(select).map((key) => [key, full[key]]))
    })

    const { default: handler } = await import('../../../../../server/api/user/me.get')
    const result = await (handler as any)({})

    expect(result.pendingSubscriptionTier).toBe('SUPPORTER')
    expect(result.pendingSubscriptionPeriodEnd).toEqual(pendingEnd)
  })

  it('returns isAdmin false when a coach acts as an athlete who is an admin', async () => {
    getServerSession.mockResolvedValue({
      user: { id: 'admin-athlete-1', isCoaching: true, originalUserId: 'coach-1' }
    })
    findUnique.mockResolvedValue({
      id: 'admin-athlete-1',
      email: 'admin-athlete@example.com',
      name: 'Admin Athlete',
      image: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null,
      pendingSubscriptionTier: null,
      pendingSubscriptionPeriodEnd: null,
      trialEndsAt: null,
      shareRewardClaimedAt: null,
      shareRewardDaysGranted: null,
      nutritionTrackingEnabled: false,
      dashboardSettings: null,
      isAdmin: true,
      language: 'en',
      uiLanguage: 'en'
    })

    const { default: handler } = await import('../../../../../server/api/user/me.get')
    const result = await handler({} as any)

    expect(result.isAdmin).toBe(false)
  })
})

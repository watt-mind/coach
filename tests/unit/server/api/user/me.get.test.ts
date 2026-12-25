import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getServerSessionMock, findUniqueMock, relCountMock, reqCountMock, grantMock } = vi.hoisted(
  () => ({
    getServerSessionMock: vi.fn(),
    findUniqueMock: vi.fn(),
    relCountMock: vi.fn(),
    reqCountMock: vi.fn(),
    grantMock: vi.fn()
  })
)

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: findUniqueMock },
    coachingRelationship: { count: relCountMock },
    coachingRequest: { count: reqCountMock }
  }
}))

vi.mock('../../../../../server/utils/entitlements', () => ({
  getUserEntitlements: vi.fn(() => ({
    tier: 'FREE',
    autoSync: false,
    autoAnalysis: false,
    aiModel: 'flash',
    priorityProcessing: false,
    proactivity: false
  }))
}))

vi.mock('../../../../../server/utils/partner-campaigns', () => ({
  getActivePromotionalGrant: grantMock
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const { default: handler } = await import('../../../../../server/api/user/me.get')

describe('GET /api/user/me coachingRole counts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'user-1' } })
    findUniqueMock.mockResolvedValue({
      id: 'user-1',
      email: 'athlete@example.test',
      name: 'Athlete',
      image: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionTier: 'FREE',
      subscriptionStatus: 'NONE',
      subscriptionPeriodEnd: null,
      trialEndsAt: null,
      shareRewardClaimedAt: null,
      shareRewardDaysGranted: null,
      nutritionTrackingEnabled: true,
      dashboardSettings: null,
      isAdmin: false,
      language: 'English',
      uiLanguage: 'en'
    })
    grantMock.mockResolvedValue(null)
  })

  it('adds coachingRole counts for a non-coach athlete without changing existing fields', async () => {
    relCountMock.mockResolvedValueOnce(0).mockResolvedValueOnce(1)
    reqCountMock.mockResolvedValueOnce(0)

    const result: any = await handler({} as any)

    expect(result.id).toBe('user-1')
    expect(result.entitlements.tier).toBe('FREE')
    expect(result.coachingRole).toEqual({
      coachedAthletesCount: 0,
      pendingCoachRequestsCount: 0,
      ownCoachesCount: 1,
      isCoachForAnyone: false,
      isPureAthlete: true
    })
    expect(relCountMock).toHaveBeenCalledWith({
      where: { coachId: 'user-1', status: 'ACTIVE' }
    })
    expect(relCountMock).toHaveBeenCalledWith({
      where: { athleteId: 'user-1', status: 'ACTIVE' }
    })
    expect(reqCountMock).toHaveBeenCalledWith({
      where: { coachId: 'user-1', status: 'PENDING' }
    })
  })

  it('marks users with coached athletes or pending requests as coaches', async () => {
    relCountMock.mockResolvedValueOnce(0).mockResolvedValueOnce(1)
    reqCountMock.mockResolvedValueOnce(2)

    const result: any = await handler({} as any)

    expect(result.coachingRole).toEqual({
      coachedAthletesCount: 0,
      pendingCoachRequestsCount: 2,
      ownCoachesCount: 1,
      isCoachForAnyone: true,
      isPureAthlete: false
    })
  })
})

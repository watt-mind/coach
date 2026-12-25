import { beforeEach, expect, it, vi } from 'vitest'

const { db } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    partnerCampaignRedemption: { findFirst: vi.fn() },
    $queryRaw: vi.fn(async () => [])
  }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: db }))

beforeEach(() => {
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('prisma', db)
})

const later = new Date(Date.now() + 86_400_000)

async function quotasOf(user: Record<string, unknown>, grantedTier?: string) {
  // Like the database: returns only the selected fields.
  db.user.findUnique.mockImplementation(async ({ select }) =>
    Object.fromEntries(Object.keys(select).map((key) => [key, user[key]]))
  )
  db.partnerCampaignRedemption.findFirst.mockResolvedValue(
    grantedTier ? { grantedTier, endsAt: later, campaign: {} } : null
  )
  const { default: handler } = await import('../../../../../server/api/profile/quotas.get')
  return (handler as any)({})
}

it.each([
  { tier: 'FREE', status: 'NONE', active: true, effectiveTier: 'SUPPORTER' },
  { tier: 'SUPPORTER', status: 'ACTIVE', active: false, effectiveTier: 'SUPPORTER' },
  { tier: 'PRO', status: 'CANCELED', active: false, effectiveTier: 'PRO' }
])(
  'reports the trial of a $tier/$status user only without a plan (CW-750)',
  async ({ tier, status, active, effectiveTier }) => {
    const result = await quotasOf({
      subscriptionTier: tier,
      subscriptionStatus: status,
      subscriptionPeriodEnd: tier === 'FREE' ? null : later,
      trialEndsAt: later
    })
    expect(result).toMatchObject({ tier, trialEndsAt: later, isTrialActive: active, effectiveTier })
  }
)

it.each([
  { name: 'lifetime access', status: 'CONTRIBUTOR', grant: undefined, access: 'PRO', next: [] },
  { name: 'a Pro grant', status: 'NONE', grant: 'PRO', access: 'PRO', next: [] },
  {
    name: 'a Supporter grant',
    status: 'NONE',
    grant: 'SUPPORTER',
    access: 'SUPPORTER',
    next: ['PRO']
  },
  { name: 'nothing', status: 'NONE', grant: undefined, access: 'FREE', next: ['SUPPORTER', 'PRO'] }
])('offers a user with $name only what they do not have (CW-750)', async (item) => {
  const result = await quotasOf(
    {
      subscriptionTier: 'FREE',
      subscriptionStatus: item.status,
      subscriptionPeriodEnd: null,
      trialEndsAt: null
    },
    item.grant
  )
  expect(result.effectiveTier).toBe(item.access)
  expect(result.quotas.length).toBeGreaterThan(0)
  for (const { nextTier } of result.quotas) {
    if (item.next.length) expect(item.next).toContain(nextTier)
    else expect(nextTier).toBeFalsy()
  }
})

it('includes feature codes for PRO users as well as FREE and SUPPORTER users', async () => {
  const result = await quotasOf({
    subscriptionTier: 'PRO',
    subscriptionStatus: 'ACTIVE',
    subscriptionPeriodEnd: later,
    trialEndsAt: null
  })

  expect(result.effectiveTier).toBe('PRO')
  const chatQuota = result.quotas.find((q: any) => q.operation === 'chat')
  const workoutQuota = result.quotas.find((q: any) => q.operation === 'workout_analysis')
  expect(chatQuota?.feature).toBe('COACH_CHAT')
  expect(workoutQuota?.feature).toBe('ACTIVITY_ANALYSIS')
})

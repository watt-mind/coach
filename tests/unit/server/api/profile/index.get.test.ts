import { beforeEach, expect, it, vi } from 'vitest'

const findUnique = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: 70, source: null })) }
}))

beforeEach(() => {
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('prisma', { user: { findUnique } })
})

it('tells which login methods must be confirmed', async () => {
  const createdAt = new Date()
  const strava = { provider: 'strava', providerAccountId: '42', createdAt }
  const google = { provider: 'google', providerAccountId: '43', createdAt }
  findUnique.mockResolvedValue({
    id: 'user-1',
    personalBests: [],
    accounts: [
      { ...strava, confirmationRequiredAt: new Date() },
      { ...google, confirmationRequiredAt: null }
    ]
  })
  const { default: handler } = await import('../../../../../server/api/profile/index.get')

  const { profile } = await (handler as any)({})
  expect(profile.accounts).toEqual([
    { ...strava, confirmationRequired: true },
    { ...google, confirmationRequired: false }
  ])
  expect(findUnique.mock.calls[0]![0].select.accounts.select).toMatchObject({
    confirmationRequiredAt: true
  })
})

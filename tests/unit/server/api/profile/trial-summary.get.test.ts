import { beforeEach, expect, it, vi } from 'vitest'

const { findUnique, groupBy } = vi.hoisted(() => ({ findUnique: vi.fn(), groupBy: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique }, llmUsage: { groupBy } }
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)

const summary = async (user: object) => {
  findUnique.mockResolvedValue(user)
  const handler = (await import('../../../../../server/api/profile/trial-summary.get'))
    .default as any
  return handler({})
}
const day = (n: number) => new Date(Date.UTC(2026, 0, n, 12))

beforeEach(() => {
  vi.clearAllMocks()
  groupBy.mockResolvedValue([])
})

it.each([
  ['a plain trial', { trialEndsAt: day(15) }, day(1)],
  [
    'a trial prolonged while it ran',
    { trialEndsAt: day(18), shareRewardClaimedAt: day(10), shareRewardDaysGranted: 3 },
    day(1)
  ],
  [
    'days claimed after the trial',
    { trialEndsAt: day(33), shareRewardClaimedAt: day(30), shareRewardDaysGranted: 3 },
    day(30)
  ]
])('counts the usage of %s from its start', async (_name, user, start) => {
  await expect(summary(user)).resolves.toMatchObject({ trialStart: start })
  expect(groupBy.mock.calls[0]![0].where.createdAt).toEqual({ gte: start, lte: user.trialEndsAt })
})

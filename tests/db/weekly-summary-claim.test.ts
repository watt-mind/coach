import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { weeklySummaryCron } from '../../trigger/weekly-summary'

vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../server/utils/quotas/engine', () => ({
  resolveEffectiveTierForUser: async () => 'PRO'
}))
vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  findActiveRunTags: async () => new Set()
}))

const userId = 'weekly-summary-claim-user'
/** A Sunday evening. */
const now = new Date('2026-11-08T19:20:00Z')

beforeEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: {
      id: userId,
      email: 'weekly-summary-claim@example.test',
      timezone: 'UTC',
      subscriptionTier: 'PRO',
      aiWeeklySummaryEnabled: true,
      lastLoginAt: now,
      workouts: {
        create: {
          externalId: 'weekly-claim',
          source: 'manual',
          title: 'Ride',
          date: new Date('2026-11-07T10:00:00Z'),
          durationSec: 3600
        }
      }
    }
  })
})

afterAll(async () => {
  vi.useRealTimers()
  await prisma.user.deleteMany({ where: { id: userId } })
})

it('starts one report when two runs overlap', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now })

  await Promise.all([(weeklySummaryCron as any).run(), (weeklySummaryCron as any).run()])

  expect(await prisma.report.count({ where: { userId } })).toBe(1)
})

import { expect, it, vi } from 'vitest'

const { generate } = vi.hoisted(() => ({ generate: vi.fn(async () => ({})) }))

vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (config: any) => config,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    calendarNote: { findMany: vi.fn(async () => []) },
    goal: {
      findMany: vi.fn(async () => [
        {
          id: 'g1',
          type: 'PERFORMANCE',
          title: 'FTP',
          metric: 'FTP (Watts)',
          startValue: 200,
          currentValue: 200,
          targetValue: 300,
          createdAt: new Date(),
          events: []
        },
        {
          id: 'g2',
          type: 'CONSISTENCY',
          title: 'Rest',
          metric: 'Workouts',
          startValue: 0,
          currentValue: 0,
          targetValue: 0,
          createdAt: new Date(),
          events: []
        },
        {
          id: 'g3',
          type: 'CONSISTENCY',
          title: 'Train often',
          metric: 'Workouts',
          startValue: 1,
          currentValue: 1,
          targetValue: 4,
          createdAt: new Date(),
          events: []
        },
        {
          id: 'g4',
          type: 'BODY_COMPOSITION',
          title: 'Lean out',
          metric: 'body_fat',
          startValue: 20,
          currentValue: 14,
          targetValue: 15,
          createdAt: new Date(),
          events: []
        }
      ])
    },
    user: { findUnique: vi.fn(async () => ({ ftp: 250 })) },
    report: { findFirst: vi.fn(), findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: generate }))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn(async () => ({}))
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn(async () => [{ durationSec: 3600 }, { durationSec: 3600 }])
  }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn(async () => [{ recoveryScore: 90 }, { recoveryScore: null }])
  }
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: null })) }
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))

it('reviews an FTP goal at the profile FTP and keeps zero values', async () => {
  const { reviewGoalsTask } = await import('../../../trigger/review-goals')
  await (reviewGoalsTask as any).run({ userId: 'user-1' })

  const prompt = (generate.mock.calls[0] as any)[0] as string
  expect(prompt).toContain('Current Value: 250')
  expect(prompt).toContain('Progress: 50%')
  expect(prompt).toContain('Start Value: 0')
  expect(prompt).toContain('Target Value: 0')

  const goal = (id: string) => prompt.split(`Goal ID: ${id}`)[1]!.split('---')[0]!
  expect(goal('g3')).toContain('Current Value: 2 (completed this week')
  expect(goal('g3')).toContain('Progress: 50%')
  expect(goal('g4')).toContain('Current Value: 14 (as last entered')
  expect(goal('g4')).toContain('Progress: 100%')
})

it.each(['review-goals', 'suggest-goals'])(
  'gives the measured recovery only in %s (CW-1413)',
  async (file) => {
    generate.mockClear()
    const tasks: any =
      file === 'review-goals'
        ? await import('../../../trigger/review-goals')
        : await import('../../../trigger/suggest-goals')
    await (tasks.reviewGoalsTask ?? tasks.suggestGoalsTask).run({ userId: 'user-1' })

    const prompt = (generate.mock.calls[0] as any)[0] as string
    expect(prompt).toContain('Average Recovery Score: 90% (1 day with a score)')
    expect(prompt).toContain('Total TSS: unknown (2 workouts have no load on record)')
  }
)

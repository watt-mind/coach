import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  body: {} as Record<string, unknown>,
  preset: 'planned-vs-completed',
  scope: vi.fn(),
  workouts: vi.fn(),
  planned: vi.fn()
}))
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  getRouterParam: () => mocks.preset,
  readBody: async () => mocks.body
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'athlete' } })
}))
vi.mock('../../../../../server/utils/analyticsScope', () => ({
  resolveAnalyticsScopeUserIds: mocks.scope
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findMany: mocks.workouts },
    plannedWorkout: { findMany: mocks.planned }
  }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn()
}))

async function run(timeRange?: { startDate?: string; endDate?: string }, preset?: string) {
  mocks.preset = preset ?? 'planned-vs-completed'
  mocks.body = {
    timeRange,
    presetOptions: preset === 'compliance' ? { mode: 'session-density' } : {}
  }
  const { default: handler } =
    await import('../../../../../server/api/analytics/presets/[preset].post')
  return (await handler({} as any)) as { labels: string[] }
}

describe('analytics preset time ranges', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.scope.mockResolvedValue(['athlete'])
    mocks.workouts.mockResolvedValue([])
    mocks.planned.mockResolvedValue([])
  })

  it.each([
    ['reversed', { startDate: '2026-11-09', endDate: '2026-11-01' }],
    ['unparseable', { startDate: 'nope', endDate: '2026-11-01' }],
    ['longer than the limit', { startDate: '1900-01-01', endDate: '2026-11-01' }]
  ])('rejects a %s range before running any query', async (_name, timeRange) => {
    await expect(run(timeRange)).rejects.toMatchObject({ statusCode: 400 })
    expect(mocks.scope).not.toHaveBeenCalled()
    expect(mocks.workouts).not.toHaveBeenCalled()
    expect(mocks.planned).not.toHaveBeenCalled()
  })

  it('returns one weekly bucket for a range inside a single week', async () => {
    const chart = await run({ startDate: '2026-11-03', endDate: '2026-11-05' }, 'compliance')
    expect(chart.labels).toEqual(['2026-11-02'])
  })

  it('includes the first and last week of a longer range', async () => {
    // Starts on a Sunday and ends on a Monday, so both edge weeks are partial.
    const chart = await run({ startDate: '2026-11-01', endDate: '2026-11-16' }, 'compliance')
    expect(chart.labels).toEqual(['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16'])
  })

  it('defaults to the last 90 days', async () => {
    const chart = await run(undefined, 'compliance')
    expect(chart.labels.length).toBeGreaterThanOrEqual(13)
    expect(chart.labels.length).toBeLessThanOrEqual(14)
  })
})

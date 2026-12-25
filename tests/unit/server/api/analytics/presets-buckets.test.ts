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
    user: { findMany: async () => [] },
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

async function run(
  timeRange?: { startDate?: string; endDate?: string },
  preset?: string,
  presetOptions: Record<string, unknown> = preset === 'compliance'
    ? { mode: 'session-density' }
    : {}
) {
  mocks.preset = preset ?? 'planned-vs-completed'
  mocks.body = {
    timeRange,
    presetOptions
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

describe('ACWR preset', () => {
  const DAY_MS = 24 * 60 * 60 * 1000
  const dayKey = (index: number) =>
    new Date(Date.UTC(2026, 0, 1) + index * DAY_MS).toISOString().slice(0, 10)

  it('compares 7-day with 28-day load for each athlete, including the first 28 days', async () => {
    // Day 0 is the first charted day; the 28 days before it only feed the averages.
    const days = Array.from({ length: 68 }, (_, i) => i - 28)
    const load = (userId: string, day: number) =>
      userId === 'a' ? 50 + ((day + 28) % 5) * 10 : day < 10 ? 0 : 70
    mocks.scope.mockResolvedValue(['a', 'b'])
    mocks.workouts.mockResolvedValue(
      ['a', 'b'].flatMap((userId) =>
        days.map((day) => ({
          userId,
          date: new Date(`${dayKey(day)}T09:00:00Z`),
          tss: load(userId, day),
          trainingLoad: null
        }))
      )
    )

    const chart: any = await run({ startDate: dayKey(0), endDate: dayKey(39) }, 'compliance', {
      mode: 'acwr'
    })

    const average = (userId: string, day: number, length: number) =>
      Array.from({ length }, (_, i) => load(userId, day - i)).reduce((a, b) => a + b, 0) / length
    const expected = (userId: string) =>
      Array.from({ length: 40 }, (_, day) => {
        const chronic = average(userId, day, 28)
        return chronic ? Math.round((average(userId, day, 7) / chronic) * 100) / 100 : null
      })
    expect(chart.labels).toEqual(Array.from({ length: 40 }, (_, day) => dayKey(day)))
    expect(chart.datasets.map((dataset: any) => dataset.data)).toEqual([
      expected('a'),
      expected('b')
    ])
    expect(chart.datasets[1].data.slice(8, 12)).toEqual([null, null, 4, 4])
  })
})

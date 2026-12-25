import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  body: {} as Record<string, unknown>,
  preset: 'power-duration',
  scope: vi.fn(),
  workouts: vi.fn(),
  users: vi.fn(),
  wellness: vi.fn(),
  runSettings: vi.fn(),
  streams: new Map<string, Record<string, number[]>>()
}))
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  getRouterParam: () => mocks.preset,
  readBody: async () => mocks.body
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'a' } })
}))
vi.mock('../../../../../server/utils/analyticsScope', () => ({
  resolveAnalyticsScopeUserIds: mocks.scope
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findMany: mocks.workouts },
    user: { findMany: mocks.users },
    wellness: { findMany: mocks.wellness }
  }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getDefault: async () => ({ ftp: 250, thresholdPace: 8 }),
    getForActivityType: mocks.runSettings
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (records: { id: string }[]) =>
    records.map((record) => ({ ...record, streams: mocks.streams.get(record.id) }))
}))

async function run(preset: string, presetOptions: Record<string, unknown>) {
  mocks.preset = preset
  mocks.body = {
    timeRange: { startDate: '2026-11-08T00:00:00.000Z', endDate: '2026-11-08T23:59:59.999Z' },
    presetOptions
  }
  const { default: handler } =
    await import('../../../../../server/api/analytics/presets/[preset].post')
  return (await handler({} as any)) as any
}

const workout = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  userId: 'a',
  date: new Date('2026-11-08T12:00:00Z'),
  type: 'Ride',
  durationSec: 3600,
  ...extra
})

describe('analytics presets data', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.streams.clear()
    mocks.scope.mockResolvedValue(['a'])
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC' }])
    mocks.workouts.mockResolvedValue([])
    mocks.wellness.mockResolvedValue([])
    mocks.runSettings.mockResolvedValue({ thresholdPace: 3 })
  })

  it('counts a recording pause as time, and takes no best from an average', async () => {
    mocks.workouts.mockResolvedValue([
      workout('paused'),
      workout('summary-only', { durationSec: 60, averageWatts: 450 })
    ])
    mocks.streams.set('paused', { time: [0, 1, 2, 298, 299, 300], watts: Array(6).fill(300) })

    const chart = await run('power-duration', { mode: 'power-duration-curve' })

    const best = Object.fromEntries(chart.datasets[0].data.map((p: any) => [p.x, p.y]))
    expect(best[300]).toBeLessThan(20)
    expect(best[60]).toBeLessThan(20)
    expect(best[1200]).toBe(0)
  })

  it('builds weekly pace zones from runs and the running threshold', async () => {
    await run('power-duration', { mode: 'weekly-pace-zones' })

    expect(mocks.workouts.mock.calls[0]![0].where.type).toEqual({
      in: ['Run', 'VirtualRun', 'TrailRun']
    })
    expect(mocks.runSettings).toHaveBeenCalledWith('a', 'Run')
  })

  it('keeps two athletes of one name apart in the heatmap', async () => {
    mocks.scope.mockResolvedValue(['a', 'b'])
    mocks.users.mockResolvedValue([
      { id: 'a', name: 'Alex' },
      { id: 'b', name: 'Alex' }
    ])
    mocks.wellness.mockResolvedValue([
      { userId: 'a', date: new Date('2026-11-08T00:00:00Z'), recoveryScore: 90 },
      { userId: 'b', date: new Date('2026-11-08T00:00:00Z'), recoveryScore: 22 }
    ])

    const chart = await run('team-heatmap', { mode: 'recovery' })

    expect(chart.yLabels).toEqual(['Alex', 'Alex'])
    expect(chart.yKeys).toEqual(['a', 'b'])
    expect(chart.matrix.map((point: any) => [point.y, point.value])).toEqual([
      ['a', 90],
      ['b', 22]
    ])
  })

  it('takes a chosen day and its week from the athlete calendar', async () => {
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'America/Los_Angeles' }])
    // Sunday 20:00 in Los Angeles
    mocks.workouts.mockResolvedValue([workout('late', { date: new Date('2026-11-09T04:00:00Z') })])

    const chart = await run('compliance', { mode: 'session-density' })

    expect(mocks.workouts.mock.calls[0]![0].where.date).toEqual({
      gte: new Date('2026-11-08T08:00:00.000Z'),
      lte: new Date('2026-11-09T07:59:59.999Z')
    })
    expect(chart.labels).toEqual(['2026-11-02'])
    expect(chart.datasets[0].data).toEqual([1])
  })
})

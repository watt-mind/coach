import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  body: {} as Record<string, unknown>,
  preset: 'power-duration',
  scope: vi.fn(),
  workouts: vi.fn(),
  users: vi.fn(),
  wellness: vi.fn(),
  nutrition: vi.fn(),
  readinessHistory: vi.fn(),
  runSettings: vi.fn(),
  settings: vi.fn(),
  ftpHistory: vi.fn(async () => ({ workouts: [] })),
  historicFtp: vi.fn(async (..._args: unknown[]): Promise<number | null> => null),
  fitness: new Map<string, number>(),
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
    wellness: { findMany: mocks.wellness },
    nutrition: { findMany: mocks.nutrition },
    $queryRaw: mocks.readinessHistory
  }
}))
vi.mock('../../../../../server/utils/training-stress', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/training-stress')>()),
  correctWellnessLoads: async (userId: string, wellness: any[]) =>
    wellness.map((day) => ({ ...day, ctl: mocks.fitness.get(userId) ?? day.ctl }))
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getDefault: mocks.settings,
    getForActivityType: mocks.runSettings
  }
}))
vi.mock('../../../../../server/utils/repositories/userRepository', () => ({
  loadFtpHistory: mocks.ftpHistory,
  userRepository: { findFtpForDate: mocks.historicFtp }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (records: { id: string }[]) =>
    records.map((record) => ({ ...record, streams: mocks.streams.get(record.id) }))
}))

async function run(
  preset: string,
  presetOptions: Record<string, unknown>,
  timeRange = { startDate: '2026-11-08T00:00:00.000Z', endDate: '2026-11-08T23:59:59.999Z' }
) {
  mocks.preset = preset
  mocks.body = {
    timeRange,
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
    mocks.fitness.clear()
    mocks.scope.mockResolvedValue(['a'])
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC' }])
    mocks.workouts.mockResolvedValue([])
    mocks.wellness.mockResolvedValue([])
    mocks.runSettings.mockResolvedValue({ thresholdPace: 3 })
    mocks.settings.mockResolvedValue({ ftp: 250, thresholdPace: 8 })
  })

  it('leaves no gap between a rolling block and the one before it', async () => {
    await run(
      'compliance',
      { mode: 'prior-block-vs-current-block' },
      { startDate: '2026-11-01T12:00:00.000Z', endDate: '2026-12-01T12:00:00.000Z' }
    )

    const [current, previous] = mocks.workouts.mock.calls.map(
      (call) => call[0].where.OR?.[0].date ?? call[0].where.date
    )
    expect(current.gte.getTime() - previous.lte.getTime()).toBe(1)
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
    // Longer than the activity, so there is no best
    expect(best).not.toHaveProperty('1200')
  })

  it('builds weekly pace zones from runs and the running threshold', async () => {
    await run('power-duration', { mode: 'weekly-pace-zones' })

    expect(mocks.workouts.mock.calls[0]![0].where.type.in).toEqual(
      expect.arrayContaining(['Run', 'Running', 'VirtualRun', 'TrailRun', 'Trailrunning'])
    )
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

  it('derives the fatigue form and keeps missing values empty', async () => {
    mocks.scope.mockResolvedValue(['a', 'b'])
    mocks.users.mockResolvedValue([
      { id: 'a', name: 'Alex' },
      { id: 'b', name: 'Bo' }
    ])
    const date = new Date('2026-11-08T00:00:00Z')
    mocks.wellness.mockResolvedValue([
      { userId: 'a', date, ctl: 60, atl: 72, recoveryScore: null },
      { userId: 'b', date, ctl: null, atl: 50, recoveryScore: null }
    ])

    const fatigue = await run('team-heatmap', { mode: 'fatigue' })
    const recovery = await run('team-heatmap', { mode: 'recovery' })

    expect(fatigue.matrix.map((point: any) => point.value)).toEqual([-12, null])
    expect(recovery.matrix.map((point: any) => point.value)).toEqual([null, null])
  })

  it('pairs a workout with the wellness of its own athlete', async () => {
    mocks.scope.mockResolvedValue(['a', 'b'])
    mocks.users.mockResolvedValue([
      { id: 'a', timezone: 'UTC' },
      { id: 'b', timezone: 'UTC' }
    ])
    const date = new Date('2026-11-08T00:00:00Z')
    mocks.wellness.mockResolvedValue([
      { userId: 'a', date, recoveryScore: 90, readiness: null },
      { userId: 'b', date, recoveryScore: 22, readiness: null }
    ])
    mocks.workouts.mockResolvedValue([workout('one', { tss: 50 })])

    const chart = await run('correlation', { mode: 'wellness-load' })

    expect(chart.datasets[0].data.map((point: any) => point.x)).toEqual([90])
  })

  it('plots a readiness that was entered as a percentage as it is', async () => {
    mocks.scope.mockResolvedValue(['a'])
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC' }])
    const history = [{ source: 'manual_edit', changes: { readiness: { old: null, new: 8 } } }]
    mocks.wellness.mockResolvedValue([
      { id: 'small', userId: 'a', date: new Date('2026-11-08T00:00:00Z'), readiness: 8 },
      { id: 'large', userId: 'a', date: new Date('2026-11-07T00:00:00Z'), readiness: 80 }
    ])
    mocks.readinessHistory.mockResolvedValue([{ id: 'small', history }])
    mocks.workouts.mockResolvedValue([
      workout('one', { tss: 50, overallScore: 8 }),
      workout('not analyzed', { tss: 150, overallScore: null })
    ])

    const chart = await run('correlation', { mode: 'readiness-performance' })

    // A load is not a score, so a workout without one has no place on this axis.
    expect(chart.datasets[0].data).toMatchObject([{ x: 8, y: 8 }])
    expect(chart.datasets[0].data).toHaveLength(1)
    // A year of whole histories is tens of megabytes, so only the needed part is read.
    expect(mocks.wellness.mock.calls[0]![0].select.history).toBeUndefined()
    expect(mocks.readinessHistory.mock.calls[0]!.slice(1)).toEqual([['small']])
  })

  it('bounds wellness of a rolling range by the athlete calendar days', async () => {
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'Pacific/Auckland' }])

    const chart = await run(
      'correlation',
      { mode: 'hrv-rhr-dual-axis' },
      { startDate: '2026-11-07T12:00:00.000Z', endDate: '2026-11-08T12:00:00.000Z' }
    )

    expect(mocks.wellness.mock.calls[0]![0].where.date).toEqual({
      gte: new Date('2026-11-08T00:00:00Z'),
      lte: new Date('2026-11-09T00:00:00Z')
    })
    expect(chart.labels).toEqual(['2026-11-08', '2026-11-09'])
  })

  it.each(['weekly-power-zones', 'time-above-threshold'])(
    'keeps the time of a sparse recording in %s',
    async (mode) => {
      mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC', ftp: 250 }])
      const time = Array.from({ length: 121 }, (_, i) => i * 30)
      mocks.workouts.mockResolvedValue([workout('sparse')])
      mocks.streams.set('sparse', { time, watts: time.map(() => 300) })

      const chart = await run('power-duration', { mode })

      const hours = chart.datasets.reduce((sum: number, set: any) => sum + set.data[0], 0)
      expect(hours).toBeCloseTo(1, 1)
    }
  )

  const seconds = Array.from({ length: 3600 }, (_, i) => i)

  it('takes the time above threshold from the power, not from the stored joules', async () => {
    mocks.workouts.mockResolvedValue([workout('ride', { workAboveFtp: 30000 })])
    mocks.streams.set('ride', { time: seconds, watts: seconds.map((i) => (i < 1800 ? 300 : 100)) })

    const chart = await run('power-duration', { mode: 'time-above-threshold' })

    expect(chart.datasets[0].data).toEqual([0.5])
  })

  it.each([
    ['no threshold of its own', { ftp: 250, isDefault: true }, null],
    ['a running threshold', { ftp: 280, isDefault: false, source: 'intervals' }, 0.5]
  ])('measures a run with %s not against the cycling one (CW-1406)', async (_, profile, hours) => {
    mocks.runSettings.mockResolvedValue(profile)
    // An intensity above 1 is left over from a calculation with the cycling threshold
    mocks.workouts.mockResolvedValue([workout('run', { type: 'Run', ftp: 250, intensity: 1.2 })])
    mocks.streams.set('run', { time: seconds, watts: seconds.map((i) => (i < 1800 ? 300 : 260)) })

    const chart = await run('power-duration', { mode: 'time-above-threshold' })

    expect(chart.datasets[0].data).toEqual([hours])
  })

  it.each([
    ['weekly-power-zones', 'watts', 'powerZones', [1, 0]],
    ['weekly-hr-zones', 'heartrate', 'hrZones', [0.5, 0]],
    ['weekly-pace-zones', 'velocity', 'paceZones', [0.5, 0]]
  ])(
    'uses own boundaries in %s and counts only coasting at zero',
    async (mode, series, key, hours) => {
      const zones = {
        [key]: [
          { name: 'Own low', min: 0, max: 280 },
          { name: 'Own high', min: 281, max: 400 }
        ]
      }
      mocks.settings.mockResolvedValue(zones)
      mocks.runSettings.mockResolvedValue(zones)
      mocks.workouts.mockResolvedValue([workout('ride')])
      mocks.streams.set('ride', {
        time: seconds,
        [series]: seconds.map((i) => (i < 1800 ? 270 : 0))
      })

      const chart = await run('power-duration', { mode })

      expect(chart.datasets.map((set: any) => [set.label, set.data[0]])).toEqual([
        ['Own low', hours[0]],
        ['Own high', hours[1]]
      ])
    }
  )

  it('excludes a recorded meter outage from weekly coasting', async () => {
    mocks.workouts.mockResolvedValue([workout('ride')])
    mocks.streams.set('ride', {
      time: seconds,
      watts: seconds.map((i) => (i < 1800 ? 200 : 0)),
      extrasMeta: { powerReadings: { gaps: [[1800, 3599]] } }
    } as any)
    const chart = await run('power-duration', { mode: 'weekly-power-zones' })
    expect(chart.datasets.reduce((sum: number, set: any) => sum + set.data[0], 0)).toBe(0.5)
  })
  it('does not count a missing power sample as coasting', async () => {
    mocks.workouts.mockResolvedValue([workout('ride')])
    mocks.streams.set('ride', { time: seconds, watts: seconds.map(() => null) as any })

    const chart = await run('power-duration', { mode: 'weekly-power-zones' })

    expect(chart.datasets.every((set: any) => set.data[0] === 0)).toBe(true)
  })

  it.each([
    ['weekly-power-zones', 'powerZones', 'powerZoneTimes'],
    ['weekly-hr-zones', 'hrZones', 'hrZoneTimes']
  ])('takes recorded zone times in %s and none from an average', async (mode, key, times) => {
    mocks.settings.mockResolvedValue({
      [key]: [
        { name: 'Low', min: 0, max: 200 },
        { name: 'High', min: 201, max: 400 }
      ]
    })
    mocks.workouts.mockResolvedValue([
      workout('average', { durationSec: 3600, averageWatts: 250, averageHr: 250 }),
      workout('recorded', { durationSec: 3600, averageWatts: 250, averageHr: 250 }),
      workout('other-zones', { durationSec: 3600 })
    ])
    mocks.streams.set('recorded', { [times]: [1800, 900] } as any)
    mocks.streams.set('other-zones', { [times]: [1800, 900, 900] } as any)

    const chart = await run('power-duration', { mode })

    expect(chart.datasets.map((set: any) => set.data[0])).toEqual([0.5, 0.25])
  })

  it('invents no threshold pace', async () => {
    mocks.runSettings.mockResolvedValue({ thresholdPace: null })

    const chart = await run('power-duration', { mode: 'weekly-pace-zones' })

    expect(chart).toMatchObject({ datasets: [], unsupportedReason: expect.any(String) })
  })

  it('leaves a week without power empty', async () => {
    mocks.workouts.mockResolvedValue([workout('ride')])
    mocks.streams.set('ride', { time: seconds, watts: seconds.map(() => 200) })

    const chart = await run(
      'power-duration',
      { mode: 'peak-power-trend' },
      { startDate: '2026-10-26T00:00:00.000Z', endDate: '2026-11-08T23:59:59.999Z' }
    )

    expect(chart.datasets[0].data).toEqual([null, 200])
  })

  it('weights the decoupling of a day by the length of its sessions', async () => {
    mocks.workouts.mockResolvedValue([
      workout('long', { decoupling: 8, durationSec: 5400 }),
      workout('short', { decoupling: 4, durationSec: 1800 })
    ])

    const chart = await run('compliance', { mode: 'aerobic-decoupling' })

    expect(chart.datasets[0].data).toEqual([7])
  })

  it('counts a run above its own threshold only (CW-1423)', async () => {
    const hours = async (profile: Record<string, unknown>) => {
      mocks.runSettings.mockResolvedValue(profile)
      const chart = await run('power-duration', { mode: 'time-above-threshold' })
      return chart.datasets[0].data[0]
    }
    mocks.workouts.mockResolvedValue([workout('run', { type: 'Run' })])
    const time = Array.from({ length: 3601 }, (_, i) => i)
    mocks.streams.set('run', { time, watts: time.map(() => 260) })

    // The default profile holds the cycling FTP of 250 W
    expect(await hours({ isDefault: true, ftp: 250 })).toBe(0)
    expect(await hours({ types: ['Run'], source: 'intervals', ftp: 300 })).toBe(0)
    expect(await hours({ types: ['Run'], source: 'intervals', ftp: 255 })).toBe(1)
  })

  it.each([
    ['a run', { type: 'Run', ftp: 250 }],
    ['an Intervals.icu workout', { type: 'Run', ftp: 250, source: 'intervals' }],
    ['a ride', { type: 'Ride', ftp: 250 }]
  ])('does not invent time above threshold from the intensity of %s', async (_name, extra) => {
    mocks.runSettings.mockResolvedValue({ isDefault: true, ftp: 250 })
    mocks.workouts.mockResolvedValue([workout('w', { intensity: 1.1, ...extra })])
    const chart = await run('power-duration', { mode: 'time-above-threshold' })
    expect(chart.datasets[0].data[0]).toBeNull()
  })
})

describe('prior block vs current block (CW-1431)', () => {
  it('keeps the whole prior block where it touches one calendar week more', async () => {
    vi.clearAllMocks()
    mocks.scope.mockResolvedValue(['a'])
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC' }])
    // Sunday the 4th and Monday the 5th of January, before Tuesday and Wednesday of one week
    mocks.workouts
      .mockResolvedValueOnce([workout('now', { date: new Date('2026-01-06T12:00:00Z'), tss: 50 })])
      .mockResolvedValueOnce([
        workout('sun', { date: new Date('2026-01-04T12:00:00Z'), tss: 10 }),
        workout('mon', { date: new Date('2026-01-05T12:00:00Z'), tss: 90 }),
        // Not on an axis called TSS
        workout('trimp', { date: new Date('2026-01-05T15:00:00Z'), tss: null, trimp: 60 })
      ])

    const chart = await run(
      'compliance',
      { mode: 'prior-block-vs-current-block' },
      { startDate: '2026-01-06T00:00:00.000Z', endDate: '2026-01-07T23:59:59.999Z' }
    )

    expect(chart.labels).toEqual(['2026-01-05'])
    expect(chart.datasets.map((set: any) => set.data)).toEqual([[50], [100]])
  })
})

describe('daily charts of several athletes (CW-1301)', () => {
  const date = new Date('2026-11-08T00:00:00Z')
  const valuesOf = async (mode: string) =>
    (await run('correlation', { mode })).datasets.map(({ data }: any) =>
      data.filter((value: number | null) => value !== null)
    )

  beforeEach(() => {
    mocks.scope.mockResolvedValue(['a', 'b'])
    mocks.users.mockResolvedValue([
      { id: 'a', timezone: 'UTC' },
      { id: 'b', timezone: 'UTC' }
    ])
  })

  it('averages the values of a day and skips missing ones', async () => {
    mocks.wellness.mockResolvedValue([
      { date, systolic: 120, diastolic: 80, hrv: 50.25, restingHr: 50 },
      { date, systolic: 130, diastolic: null, hrv: null, restingHr: 61 }
    ])
    expect(await valuesOf('blood-pressure-trend')).toEqual([[125], [80]])
    expect(await valuesOf('hrv-rhr-dual-axis')).toEqual([[50.25], [55.5]])
  })

  it('averages how far each athlete is from the goals', async () => {
    mocks.nutrition.mockResolvedValue([
      { date, carbs: 300, carbsGoal: 200, protein: 90, proteinGoal: 100, fat: 50, fatGoal: 50 },
      { date, carbs: 100, carbsGoal: 200, protein: 120, proteinGoal: 100, fat: 60, fatGoal: 50 }
    ])
    expect(await valuesOf('macro-accuracy-delta')).toEqual([[0], [5], [5]])
  })

  it('knows no difference without an intake or a target', async () => {
    mocks.nutrition.mockResolvedValue([
      { date, carbs: null, carbsGoal: 300, protein: 80, proteinGoal: null, fat: 0, fatGoal: 50 }
    ])
    expect(await valuesOf('macro-accuracy-delta')).toEqual([[], [], [-50]])
    mocks.nutrition.mockResolvedValue([
      { date, carbs: 0, carbsGoal: 300, protein: 0, proteinGoal: 90, fat: 0, fatGoal: 50 }
    ])
    expect(await valuesOf('macro-accuracy-delta')).toEqual([[], [], []])
  })

  it('compares the recovery with sleep that is stored in seconds', async () => {
    mocks.wellness.mockResolvedValue([
      { date, sleepHours: null, sleepSecs: 28800, recoveryScore: 80 },
      { date, sleepHours: 7.5, sleepSecs: 28800, recoveryScore: 70 },
      { date, sleepHours: null, sleepSecs: null, recoveryScore: 60 }
    ])
    expect((await valuesOf('sleep-recovery'))[0].map(({ x, y }: any) => [x, y])).toEqual([
      [8, 80],
      [7.5, 70]
    ])
  })
})

it('compares the fitness of a team as each athlete sees it (CW-1301)', async () => {
  mocks.scope.mockResolvedValue(['a', 'b', 'c'])
  mocks.users.mockResolvedValue([
    { id: 'a', name: 'Alex', timezone: 'UTC' },
    { id: 'b', name: 'Bo', timezone: 'UTC' },
    { id: 'c', name: 'Cleo', timezone: 'UTC' }
  ])
  const date = new Date('2026-11-08T00:00:00Z')
  mocks.wellness.mockResolvedValue([
    { userId: 'a', date, ctl: 900, atl: 70 },
    { userId: 'b', date, ctl: 40, atl: 50 }
  ])
  mocks.fitness.set('a', 60)

  const { datasets } = await run('team-comparison', { mode: 'ctl' })

  // Cleo has no values that week, which is not a fitness of 0
  expect(datasets.map(({ label, data }: any) => [label, data])).toEqual([
    ['Alex', [60]],
    ['Bo', [40]],
    ['Cleo', [null]],
    ['Squad Average', [50]]
  ])
  mocks.fitness.clear()
})

describe('analytics presets thresholds', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.streams.clear()
    mocks.scope.mockResolvedValue(['a'])
    mocks.settings.mockResolvedValue({ ftp: 250 })
  })

  it('measures a ride against the FTP of its day, not the current one', async () => {
    mocks.historicFtp.mockResolvedValueOnce(200)
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC', ftp: 260 }])
    mocks.workouts.mockResolvedValue([workout('old')])
    const time = Array.from({ length: 3600 }, (_, i) => i)
    mocks.streams.set('old', { time, watts: time.map(() => 220) })

    const chart = await run('power-duration', { mode: 'time-above-threshold' })

    expect(chart.datasets[0].data).toEqual([1])
    expect(mocks.historicFtp).toHaveBeenCalledWith(
      'a',
      new Date('2026-11-08T12:00:00Z'),
      'Ride',
      await mocks.ftpHistory.mock.results[0]!.value
    )
  })

  it('leaves time above threshold unknown between a clear and a later setting', async () => {
    const history = {
      workouts: [],
      changes: [
        { date: new Date('2026-10-12'), value: 0, oldValue: 230 },
        { date: new Date('2026-11-15'), value: 250, oldValue: null }
      ]
    }
    mocks.ftpHistory.mockResolvedValueOnce(history)
    mocks.historicFtp.mockResolvedValueOnce(null)
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC', ftp: 250 }])
    mocks.workouts.mockResolvedValue([workout('gap', { intensity: 1.1 })])
    const time = Array.from({ length: 3600 }, (_, i) => i)
    mocks.streams.set('gap', { time, watts: time.map(() => 300) })

    const chart = await run('power-duration', { mode: 'time-above-threshold' })

    expect(chart.datasets[0].data).toEqual([null])
  })

  it('reads the FTP history once for all rides, and not for rides that name theirs', async () => {
    const rides = ['one', 'two', 'three']
    for (const id of rides) mocks.streams.set(id, { time: [0, 1, 2], watts: [300, 300, 300] })
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC', ftp: 250 }])

    mocks.workouts.mockResolvedValue(rides.map((id) => workout(id, { ftp: 240 })))
    await run('power-duration', { mode: 'time-above-threshold' })
    expect(mocks.ftpHistory).not.toHaveBeenCalled()

    mocks.workouts.mockResolvedValue(rides.map((id) => workout(id)))
    await run('power-duration', { mode: 'time-above-threshold' })
    expect(mocks.ftpHistory).toHaveBeenCalledTimes(1)
  })

  it('keeps a few minutes in a zone', async () => {
    mocks.users.mockResolvedValue([{ id: 'a', timezone: 'UTC', ftp: 250 }])
    mocks.workouts.mockResolvedValue([workout('short', { durationSec: 120 })])
    const time = Array.from({ length: 120 }, (_, i) => i)
    mocks.streams.set('short', { time, watts: time.map(() => 260) })

    const chart = await run('power-duration', { mode: 'weekly-power-zones' })

    const total = chart.datasets.reduce((sum: number, set: any) => sum + set.data[0], 0)
    expect(total).toBeCloseTo(120 / 3600, 3)
  })
})

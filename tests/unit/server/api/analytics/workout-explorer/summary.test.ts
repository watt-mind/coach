import { beforeEach, describe, expect, it, vi } from 'vitest'

import { coachingRepository } from '../../../../../../server/utils/repositories/coachingRepository'
import { sportSettingsRepository } from '../../../../../../server/utils/repositories/sportSettingsRepository'
import handler from '../../../../../../server/api/analytics/workout-explorer/summary.post'

// Hoisted so the globals exist when the handler module is evaluated.
const state = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))

  return {
    viewerId: 'athlete',
    type: 'Ride',
    workAboveFtp: null as number | null,
    settings: {} as Record<string, any>,
    streams: {} as any
  }
})

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: state.viewerId }))
}))

vi.mock('../../../../../../server/utils/db', () => {
  const workout = {
    id: 'w-1',
    userId: 'athlete',
    get type() {
      return state.type
    },
    durationSec: 3600,
    distanceMeters: 10000,
    averageSpeed: 7,
    averageWatts: 200,
    normalizedPower: 200,
    get workAboveFtp() {
      return state.workAboveFtp
    },
    isDuplicate: false
  }
  return {
    prisma: {
      workout: {
        findMany: vi.fn(async () => [workout]),
        findUnique: vi.fn(async () => workout),
        findFirst: vi.fn(async () => workout)
      },
      workoutStream: { findMany: vi.fn(async () => [state.streams]) },
      user: { findUnique: vi.fn(async () => null) }
    }
  }
})

vi.mock('../../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { checkRelationship: vi.fn() }
}))

vi.mock('../../../../../../server/utils/repositories/teamRepository', () => ({
  teamRepository: { getTeamsForUser: vi.fn(async () => []) }
}))

vi.mock('../../../../../../server/utils/repositories/analyticsRepository', () => ({
  analyticsRepository: {}
}))

vi.mock('../../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findByWorkoutId: vi.fn(async () => state.streams),
    findManyByWorkoutIds: vi.fn(async (ids: string[]) => new Map([[ids[0], state.streams]])),
    findZoneTimesByWorkoutIds: vi.fn(async (ids: string[]) => new Map([[ids[0], state.streams]])),
    findZoneFallbackSeriesByWorkoutIds: vi.fn(
      async (ids: string[]) => new Map([[ids[0], state.streams]])
    )
  },
  attachStreamToWorkout: vi.fn(async (workout: any) => ({ ...workout, streams: state.streams }))
}))

vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(), getDefault: vi.fn() }
}))

vi.mock('../../../../../../server/utils/repositories/userRepository', () => ({
  userRepository: {
    // No history here, so the day's FTP is the one in the owner's settings.
    findFtpForDate: vi.fn(async (userId: string) => state.settings[userId]?.ftp ?? null)
  }
}))

const settings = (ftp: number, boundary: number) => ({
  ftp,
  hrZones: [
    { name: 'Z1', min: 0, max: boundary - 1 },
    { name: 'Z2', min: boundary, max: 250 }
  ],
  powerZones: [
    { name: 'Z1', min: 0, max: ftp - 1 },
    { name: 'Z2', min: ftp, max: 2000 }
  ]
})

const range = { start: 0, end: 599 }

const modes = [
  ['full power zones', { summaryType: 'zones', zoneType: 'power' }],
  ['full HR zones', { summaryType: 'zones', zoneType: 'hr' }],
  ['segment power zones', { summaryType: 'zones', zoneType: 'power', range }],
  ['segment HR zones', { summaryType: 'zones', zoneType: 'hr', range }],
  ['MMP FTP annotation', { summaryType: 'advanced', advancedMode: 'mmp_curve' }],
  ['surge threshold', { summaryType: 'advanced', advancedMode: 'surge_cost_profile' }]
] as const

const run = (viewerId: string, options: object) => {
  state.viewerId = viewerId
  return (handler as any)({
    body: {
      analysis: { type: 'single_workout', mode: 'summary', workoutId: 'w-1' },
      ...options
    }
  })
}

describe('POST /api/analytics/workout-explorer/summary settings owner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.type = 'Ride'
    vi.mocked(coachingRepository.checkRelationship).mockImplementation(
      async (viewerId: string) => viewerId === 'coach'
    )
    const lookup = async (userId: string) => state.settings[userId]
    vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation(lookup)
    vi.mocked(sportSettingsRepository.getDefault).mockImplementation(lookup)

    // Sustained minute blocks. 250 W is a surge at the 200 W fallback, not at the athlete FTP.
    const samples = Array.from({ length: 600 }, (_, i) => i)
    const block = (values: number[]) => samples.map((i) => values[Math.floor(i / 60) % 4])
    state.streams = {
      time: samples,
      watts: block([100, 250, 100, 280]),
      heartrate: block([120, 170, 120, 170])
    }
  })

  describe.each(modes)('%s', (_name, options) => {
    it.each([
      ['differing', settings(400, 190)],
      ['absent', undefined]
    ])('uses the athlete settings when the coach settings are %s', async (_label, coach) => {
      state.settings = { athlete: settings(220, 150), coach }

      const own = await run('athlete', options)
      const coached = await run('coach', options)

      expect(own.unsupportedReason).toBeUndefined()
      expect(coached).toEqual(own)
    })
  })

  it('reflects the athlete settings in zones and FTP', async () => {
    state.settings = { athlete: settings(220, 150), coach: settings(400, 190) }

    const zones = await run('coach', { summaryType: 'zones', zoneType: 'power' })
    const mmp = await run('coach', { summaryType: 'advanced', advancedMode: 'mmp_curve' })

    expect(zones.datasets[0].data).toEqual([50, 50])
    expect(mmp.annotations[0].label).toBe('FTP 220W')
  })

  it('draws no cycling FTP on the power of a run (CW-1423)', async () => {
    state.type = 'Run'
    state.settings = { athlete: { ...settings(220, 150), isDefault: true } }

    const mmp = await run('athlete', { summaryType: 'advanced', advancedMode: 'mmp_curve' })

    expect(mmp.annotations).toEqual([])
  })

  it('asks for an FTP instead of assuming one for surges', async () => {
    state.settings = { athlete: { ftp: null } }

    const surges = await run('athlete', {
      summaryType: 'advanced',
      advancedMode: 'surge_cost_profile'
    })

    expect(surges).toMatchObject({ datasets: [], unsupportedReason: 'Set an FTP to see surges.' })
  })

  it.each([
    ['steps per minute', [166, 166, 166, 105, 105], 105],
    ['one leg', [83, 83, 83, 52, 52], 104]
  ])('gives the cadence of a walked segment of a run stored in %s', async (_name, cadence, spm) => {
    state.settings = { athlete: settings(220, 150) }
    state.type = 'Run'
    state.streams = { time: [0, 1, 2, 3, 4], cadence }

    const summary = await run('athlete', {
      metrics: [{ field: 'averageCadence' }],
      range: { start: 3, end: 4 }
    })

    expect(summary.datasets[0].data).toEqual([spm])
  })

  it('uses the corrected moving speed for the full workout', async () => {
    const summary = await run('athlete', { metrics: [{ field: 'averageSpeed' }] })
    expect(summary.datasets[0].data).toEqual([10])
  })
  it('splits an unevenly sampled ride at half of its time', async () => {
    const time = [
      ...Array.from({ length: 1201 }, (_, i) => i),
      ...Array.from({ length: 120 }, (_, i) => 1210 + i * 10)
    ]
    state.streams = {
      time,
      watts: time.map((second) => (second <= 1200 ? 200 : 180)),
      heartrate: time.map(() => 140)
    }

    const split = await run('athlete', {
      summaryType: 'advanced',
      advancedMode: 'half_split_power_hr'
    })

    expect(split.datasets[0].data[0]).toBeCloseTo(200)
    expect(split.datasets[0].data[1]).toBeCloseTo(180, 0)
    expect(split.annotations[0].label).toBe('Decoupling 10.0%')
  })

  it.each([
    [1000, 5],
    [10000, 50],
    [40000, 100]
  ])('scores %i J above FTP in proportion', async (workAboveFtp, score) => {
    state.workAboveFtp = workAboveFtp

    const radar = await run('athlete', {
      summaryType: 'advanced',
      advancedMode: 'session_signature_radar'
    })

    expect(radar.datasets[0].data[radar.labels.indexOf('Punch')]).toBe(score)
  })

  it('gives the average speed of a selected segment', async () => {
    state.streams = { time: [0, 10, 20, 30], distance: [0, 100, 150, 200] }

    const summary = await run('athlete', {
      metrics: [{ field: 'averageSpeed' }],
      range: { start: 10, end: 30 }
    })

    expect(summary.datasets[0].data).toEqual([18])
  })

  it('denies an unrelated viewer before reading any settings', async () => {
    state.settings = { athlete: settings(220, 150) }

    await expect(
      run('stranger', { summaryType: 'zones', zoneType: 'power' })
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(coachingRepository.checkRelationship).toHaveBeenCalledWith('stranger', 'athlete')
    expect(sportSettingsRepository.getForActivityType).not.toHaveBeenCalled()
    expect(sportSettingsRepository.getDefault).not.toHaveBeenCalled()
  })
})

describe('workout explorer summaries without some readings (CW-1431)', () => {
  const advanced = (advancedMode: string) =>
    run('athlete', { summaryType: 'advanced', advancedMode })
  const time = Array.from({ length: 601 }, (_, i) => i)
  const moving = time.map(() => 6)

  beforeEach(() => {
    state.type = 'Ride'
  })

  it('tells coasting from the cadence of a ride without power', async () => {
    state.streams = { time, velocity: moving, cadence: time.map((s) => (s <= 300 ? 90 : 0)) }

    const chart = await advanced('coasting_breakdown')

    expect(chart.datasets[0].data[0]).toBeCloseTo(50, 0)
    expect(chart.datasets[0].data[1]).toBeCloseTo(50, 0)
  })

  it('says it needs more data instead of showing only pedaling', async () => {
    state.streams = { time, velocity: moving }

    const chart = await advanced('coasting_breakdown')
    const radar = await advanced('session_signature_radar')

    expect(chart.datasets).toEqual([])
    expect(chart.unsupportedReason).toBe('Coasting needs power data, or cadence and speed data.')
    expect(radar.datasets[0].data[radar.labels.indexOf('Pedaling')]).toBeNull()
  })

  it('leaves the time without a power meter out of the halves, but not coasting', async () => {
    const seconds = Array.from({ length: 3600 }, (_, i) => i)
    state.streams = {
      time: seconds,
      watts: seconds.map((s) => ((s >= 600 && s < 1200) || s >= 2700 ? 0 : 200)),
      heartrate: seconds.map(() => 150),
      extrasMeta: { powerReadings: { gaps: [[600, 1199]] } }
    }

    const split = await advanced('half_split_power_hr')

    expect(split.datasets[0].data).toEqual([200, 100])
  })

  it('leaves strap spikes out of durability and heart rate averages', async () => {
    state.streams = {
      time,
      watts: time.map(() => 200),
      heartrate: time.map((s) => (s >= 450 && s < 480 ? 255 : 150))
    }

    const split = await advanced('half_split_power_hr')
    expect(split.datasets[1].data).toEqual([150, 150])
    expect(split.annotations[0].label).toBe('Decoupling 0.0%')
  })

  it('leaves heart rate dropouts out of the halves', async () => {
    const seconds = Array.from({ length: 60 }, (_, i) => i)
    state.streams = {
      time: seconds,
      watts: seconds.map(() => 200),
      heartrate: seconds.map((s) => (s < 15 ? 0 : 150))
    }

    const split = await advanced('half_split_power_hr')

    expect(split.datasets[1].data).toEqual([150, 150])
  })
})

describe('workout explorer coasting segments', () => {
  const time = Array.from({ length: 180 }, (_, i) => i)
  const moving = time.map(() => 10)
  // Pedaling for a minute, then a minute of descent, then pedaling again
  const descent = (value: number) => time.map((s) => (s >= 60 && s < 120 ? 0 : value))
  const coasting = () =>
    run('athlete', {
      summaryType: 'advanced',
      advancedMode: 'coasting_breakdown',
      range: { start: 60, end: 119 }
    })

  beforeEach(() => {
    state.type = 'Ride'
  })

  it.each([
    ['power and cadence', { watts: descent(200), cadence: descent(90) }],
    ['power only', { watts: descent(200) }],
    ['cadence only', { cadence: descent(90) }]
  ])('counts a segment of zeros as coasting with %s', async (_sensors, streams) => {
    state.streams = { time, velocity: moving, ...streams }

    expect((await coasting()).datasets[0].data).toEqual([0, 100])
  })

  it('does not report 100% pedaling during a stored power meter outage', async () => {
    state.streams = {
      time,
      velocity: moving,
      watts: descent(200),
      extrasMeta: { powerReadings: { gaps: [[60, 119]] } }
    }

    expect((await coasting()).datasets).toEqual([])
  })

  it('takes empty samples for missing readings, not for coasting', async () => {
    state.streams = {
      time,
      velocity: moving,
      watts: time.map((s) => (s >= 60 && s < 120 ? null : 200))
    }

    expect((await coasting()).datasets).toEqual([])
  })
})

describe('workout explorer scores without their inputs', () => {
  const time = Array.from({ length: 1201 }, (_, i) => i)
  const advanced = (advancedMode: string) =>
    run('athlete', { summaryType: 'advanced', advancedMode })

  beforeEach(() => {
    state.type = 'Ride'
    state.workAboveFtp = null
  })

  it('leaves a score unknown instead of perfect', async () => {
    state.streams = { time, distance: time.map((s) => s * 3) }

    const radar = await advanced('session_signature_radar')
    const score = (label: string) => radar.datasets[0].data[radar.labels.indexOf(label)]

    for (const label of ['Control', 'Durability', 'Efficiency', 'Recovery', 'Pedaling']) {
      expect(score(label)).toBeNull()
    }
  })

  it('says whether the half-split decoupling got better or worse', async () => {
    state.streams = {
      time,
      watts: time.map((s) => (s <= 600 ? 200 : 220)),
      heartrate: time.map(() => 150)
    }

    const split = await advanced('half_split_power_hr')

    expect(split.annotations[0].label).toBe('Decoupling -10.0%')
  })
})

it('gives a segment the zones of the thresholds, like the whole workout', async () => {
  state.type = 'Ride'
  state.settings = { athlete: { ftp: 250, hrZones: [], powerZones: [] } }
  const lookup = async (userId: string) => state.settings[userId]
  vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation(lookup)
  vi.mocked(sportSettingsRepository.getDefault).mockImplementation(lookup)
  const time = Array.from({ length: 600 }, (_, i) => i)
  state.streams = { time, watts: time.map(() => 150) }

  const zones = { summaryType: 'zones', zoneType: 'power' }
  const whole = await run('athlete', zones)
  const part = await run('athlete', { ...zones, range: { start: 0, end: 599 } })

  expect(part.datasets[0].data).toEqual(whole.datasets[0].data)
  expect(part.datasets[0].data.length).toBeGreaterThan(0)
})

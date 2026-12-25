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

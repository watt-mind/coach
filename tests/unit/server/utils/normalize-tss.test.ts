import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { normalizeTSS } from '../../../../server/utils/normalize-tss'

const state = vi.hoisted(() => ({
  heartrate: [] as number[],
  watts: null as number[] | null,
  workoutFtp: null as number | null,
  datedFtp: null as number | null,
  altitude: 0,
  loads: {} as {
    tss?: number
    hrLoad?: number
    trimp?: number
    trainingLoad?: number
    tssEstimate?: number
    source?: string
    manuallyEditedFields?: string[]
  }
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findUnique: vi.fn(async () => ({
        id: 'w-1',
        source: 'fit_file',
        durationSec: 3600,
        tss: null,
        trimp: null,
        hrLoad: null,
        ftp: state.workoutFtp,
        date: new Date('2024-05-01T00:00:00Z'),
        ...state.loads
      })),
      update: vi.fn()
    },
    user: { findUnique: vi.fn(async () => ({ ftp: null, maxHr: 190, restingHr: 50 })) }
  }
}))

vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: { heartrate: state.heartrate, watts: state.watts }
  }))
}))

vi.mock('../../../../server/utils/repositories/userRepository', () => ({
  userRepository: {
    findFtpForDate: vi.fn(async () => state.datedFtp),
    getAltitudeForDate: vi.fn(async () => state.altitude)
  }
}))

const hrLoad = async (heartrate: number[]) => {
  state.heartrate = heartrate
  vi.mocked(prisma.workout.update).mockClear()
  await normalizeTSS('w-1', 'user-1')
  return vi
    .mocked(prisma.workout.update)
    .mock.calls.map(([call]) => (call.data as any).hrLoad)
    .find((value) => value !== undefined)
}

describe('normalizeTSS heart-rate load', () => {
  beforeEach(() => vi.spyOn(console, 'log').mockImplementation(() => {}))

  it('leaves sensor gaps out of the average heart rate', async () => {
    const complete = await hrLoad([150, 150, 150, 150])

    expect(complete).toBeGreaterThan(0)
    expect(await hrLoad([150, 0, 0, 150])).toBe(complete)
  })

  it('has no negative or unknown load for unusual heart rates', async () => {
    expect(await hrLoad([40, 40, 40, 40])).toBe(0)

    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ maxHr: 50, restingHr: 60 } as any)
    expect(await hrLoad([150, 150, 150, 150])).toBe(0)
  })
})

describe('normalizeTSS estimate from the duration', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    Object.assign(state, { heartrate: [], watts: null, workoutFtp: null, datedFtp: null })
  })

  it.each([
    ['Ride', null, null, 36],
    ['Hike', null, null, 16],
    ['Walking', null, null, 16],
    ['Hike', 95, null, 14],
    ['Ride', 152, null, 64],
    ['Ride', 152, 160, 90]
  ])('of a %s at %s bpm with a maximum of %s is %s', async (type, averageHr, maxHr, tss) => {
    state.loads = { type, averageHr } as any
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ maxHr } as any)
    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ tss, source: 'estimated' })
  })
})

describe('normalizeTSS with the effort score of Strava (CW-1408)', () => {
  const strava = (score: number) => ({
    source: 'strava',
    trimp: score,
    averageHr: 152,
    rawJson: { suffer_score: score }
  })

  it.each([
    [90, 90, 'strava_suffer'],
    [150, 150, 'strava_suffer'],
    [200, 64, 'estimated'],
    [350, 64, 'estimated']
  ])('of %i for an hour gives %i', async (score, tss, source) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    Object.assign(state, { heartrate: [], watts: null, loads: strava(score) })
    vi.mocked(prisma.user.findUnique)
      .mockReset()
      .mockResolvedValueOnce({ maxHr: null } as any)
    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ tss, source })
  })
})

describe('normalizeTSS estimate of a long day (CW-1408)', () => {
  it.each([
    [8.5, 155, null, 566],
    [8.5, null, null, 306],
    [16, null, null, null],
    // A maximum in the profile that is far too low
    [2, 165, 90, null]
  ])('%d hours at %s bpm, maximum %s: %s', async (hours, averageHr, maxHr, tss) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const durationSec = hours * 3600
    Object.assign(state, { heartrate: [], watts: null, loads: { averageHr, durationSec } })
    vi.mocked(prisma.user.findUnique)
      .mockReset()
      .mockResolvedValueOnce({ maxHr } as any)
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(tss)
  })
})

describe('normalizeTSS power load', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    Object.assign(state, {
      heartrate: [],
      watts: Array(3600).fill(200),
      workoutFtp: null,
      datedFtp: null,
      altitude: 0,
      loads: {}
    })
    // The profile FTP of today, which must not decide an older workout's load.
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ftp: 300 } as any)
  })

  it('uses the FTP recorded on the workout', async () => {
    Object.assign(state, { workoutFtp: 200, datedFtp: 250 })

    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(100)
  })

  it('otherwise uses the FTP of the workout date', async () => {
    state.datedFtp = 200

    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(100)
  })

  it('adjusts that FTP for altitude without needing a profile FTP', async () => {
    Object.assign(state, { workoutFtp: 250, altitude: 3500 })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ftp: null } as any)

    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(100)
  })

  it('goes on to heart rate and an estimate when a sensor only sent zeros', async () => {
    Object.assign(state, { datedFtp: 200, watts: Array(3600).fill(0) })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ maxHr: 200, restingHr: 50 } as any)

    state.heartrate = Array(3600).fill(150)
    expect((await normalizeTSS('w-1', 'user-1', true)).source).toBe('calculated_hr')
    state.heartrate = Array(3600).fill(0)
    expect((await normalizeTSS('w-1', 'user-1', true)).source).toBe('estimated')
  })

  it('goes on to heart rate when the FTP gives a load that nobody can reach', async () => {
    Object.assign(state, { datedFtp: 50, heartrate: Array(3600).fill(150) })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ maxHr: 200, restingHr: 50 } as any)

    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ source: 'calculated_hr', tss: 56 })
    // One that is only out of date still counts, and so does an all-out short workout
    state.datedFtp = 130
    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({
      source: 'calculated_power',
      tss: 237
    })
    Object.assign(state, { datedFtp: 100, loads: { durationSec: 600 } })
    state.watts = Array(600).fill(200)
    expect((await normalizeTSS('w-1', 'user-1')).source).toBe('calculated_power')
    // But not a short one with that FTP
    Object.assign(state, { datedFtp: 50, loads: { durationSec: 1140 } })
    state.watts = Array(1140).fill(250)
    expect((await normalizeTSS('w-1', 'user-1')).source).toBe('calculated_hr')
  })

  it('goes on to heart rate when the power meter was off for most of the workout', async () => {
    const watts = Array(3600).fill(0)
    watts.fill(280, 0, 600)
    Object.assign(state, { datedFtp: 200, watts, heartrate: Array(3600).fill(150) })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ maxHr: 200, restingHr: 50 } as any)

    expect((await normalizeTSS('w-1', 'user-1', true)).source).toBe('calculated_hr')
    // A ride with long descents still goes by its power
    state.watts = watts.map((_, i) => (i % 3 === 0 ? 280 : 0))
    expect((await normalizeTSS('w-1', 'user-1', true)).source).toBe('calculated_power')
    // Also one that mostly goes down: 12 minutes of pedalling in an hour, a little at a time
    state.watts = watts.map((_, i) => (i % 300 < 60 ? 280 : 0))
    expect((await normalizeTSS('w-1', 'user-1', true)).source).toBe('calculated_power')
  })

  it('uses the heart rate load of the source before TRIMP', async () => {
    Object.assign(state, { watts: null, loads: { hrLoad: 70, trimp: 110 } })

    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ tss: 70, source: 'hr_load' })
    state.loads.trainingLoad = 80
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(80)
  })

  it('does not assume an FTP when none is known', async () => {
    expect((await normalizeTSS('w-1', 'user-1')).source).not.toBe('calculated_power')
  })

  it.each([0, 40])('keeps a load of %i that the athlete entered, even when forced', async (tss) => {
    Object.assign(state, {
      datedFtp: 200,
      loads: { tss, trainingLoad: 80, manuallyEditedFields: ['tss'] }
    })
    vi.mocked(prisma.workout.update).mockClear()

    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(tss)
    expect((await normalizeTSS('w-1', 'user-1', true)).tss).toBe(tss)
    expect(prisma.workout.update).not.toHaveBeenCalled()
  })

  it.each([
    [0, undefined, 0],
    [55, undefined, 55],
    // One hour at the FTP
    [36, 36, 100]
  ])(
    'when forced, turns %s on a workout the athlete created (estimate: %s) into %s',
    async (tss, tssEstimate, expected) => {
      Object.assign(state, {
        watts: Array(3600).fill(200),
        datedFtp: 200,
        loads: { source: 'manual', tss, tssEstimate }
      })

      expect((await normalizeTSS('w-1', 'user-1', true)).tss).toBe(expected)
    }
  )
})

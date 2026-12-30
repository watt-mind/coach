import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import {
  isDerivedTSS,
  normalizeTSS,
  recalculateDerivedTSS
} from '../../../../server/utils/normalize-tss'

const state = vi.hoisted(() => ({
  heartrate: [] as number[],
  watts: null as number[] | null,
  workoutFtp: null as number | null,
  datedFtp: null as number | null,
  altitude: 0,
  time: null as number[] | null,
  profile: null as {
    lthr?: number
    maxHr?: number
    restingHr?: number
    ftp?: number
    types?: string[]
    isDefault?: boolean
  } | null,
  extrasMeta: null as object | null,
  loads: {} as {
    type?: string
    durationSec?: number
    averageHr?: number
    normalizedPower?: number
    ftp?: number
    rawJson?: object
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
      update: vi.fn(),
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async () => null)
    },
    user: { findUnique: vi.fn(async () => ({ ftp: null, maxHr: 190, restingHr: 50 })) }
  }
}))

vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: {
      heartrate: state.heartrate,
      watts: state.watts,
      time: state.time,
      extrasMeta: state.extrasMeta
    }
  }))
}))

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(async () => state.profile),
    getDefault: vi.fn(async () => null)
  }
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

  it('estimates effort from the belt without a summary or athlete thresholds', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({} as any)
    state.heartrate = [152, 0, 152, 152]
    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ tss: 64, source: 'estimated' })
  })

  it('counts a heart rate for the time until the next sample', async () => {
    const steady = await hrLoad([150, 150])
    state.time = [0, 50]
    expect(await hrLoad([150, 100])).toBeGreaterThan(steady! * 0.95)
    state.time = null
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
    ['WeightTraining', null, null, 40],
    ['Gym', null, null, 40],
    ['Hike', null, null, 16],
    ['Walking', null, null, 16],
    ['WheelchairPushWalk', null, null, 36],
    ['Hike', 95, null, 14],
    ['Ride', 152, null, 64],
    ['Ride', 152, 160, 90]
  ])('of a %s at %s bpm with a maximum of %s is %s', async (type, averageHr, maxHr, tss) => {
    state.loads = { type, averageHr } as any
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ maxHr } as any)
    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ tss, source: 'estimated' })
  })

  it.each([
    [19, 204, 64, undefined],
    [20, 204, 56, 2],
    [250, 204, 56, 5],
    [250, 181, 64, 5]
  ])(
    'takes the peak that %i workouts reach repeatedly, %i, only if it is above 190: %i',
    async (count, maxHr, tss, skip) => {
      state.loads = { type: 'Ride', averageHr: 152 }
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ maxHr: null } as any)
      vi.mocked(prisma.workout.findFirst).mockClear()
      vi.mocked(prisma.workout.count).mockResolvedValueOnce(count)
      if (skip !== undefined) {
        vi.mocked(prisma.workout.findFirst).mockResolvedValueOnce({ maxHr } as any)
      }
      expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ tss, source: 'estimated' })
      expect(vi.mocked(prisma.workout.findFirst).mock.calls[0]?.[0]?.skip).toBe(skip)
    }
  )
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
      time: null,
      profile: null,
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
      tss: 236.7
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

  const saved = () =>
    Object.assign({}, ...vi.mocked(prisma.workout.update).mock.calls.map(([c]) => c.data))
  const stored = () => prisma.workout.findUnique({ where: { id: 'w-1' } }) as Promise<any>

  it('replaces an estimate once the streams are there, but nothing else', async () => {
    state.datedFtp = 200
    state.loads = { tss: 36, tssEstimate: 36 }
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(100)

    state.loads = { tss: 36, tssEstimate: 50 }
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(36)
  })

  it('leaves an estimate alone while there is nothing better', async () => {
    Object.assign(state, { watts: null, loads: { tss: 40, tssEstimate: 40 } })
    vi.mocked(prisma.workout.update).mockClear()

    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(40)
    expect(prisma.workout.update).not.toHaveBeenCalled()
  })

  it('saves what it calculated with in the empty fields only', async () => {
    Object.assign(state, { datedFtp: 250 })
    vi.mocked(prisma.workout.update).mockClear()
    await normalizeTSS('w-1', 'user-1')
    expect(saved()).toMatchObject({ tss: 64, ftp: 250, normalizedPower: 200, intensity: 0.8 })

    state.loads = { normalizedPower: 205 }
    vi.mocked(prisma.workout.update).mockClear()
    await normalizeTSS('w-1', 'user-1')
    expect(saved()).not.toHaveProperty('normalizedPower')
  })

  it('uses the normalized power of the device, and still knows its earlier results', async () => {
    Object.assign(state, { datedFtp: 200, loads: { normalizedPower: 220 } })
    // (220 / 200)^2 = 1.21
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(121)

    state.loads = { normalizedPower: 220, tss: 100, ftp: 200 } as any
    expect(await isDerivedTSS(await stored())).toBe(true)
  })

  it('is not moved by one impossible sample', async () => {
    state.datedFtp = 200
    state.watts![1800] = 30_000
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(100)
  })

  it('uses the heart rate thresholds of the sport', async () => {
    Object.assign(state, { watts: null, heartrate: Array(3600).fill(150), loads: { type: 'Run' } })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      maxHr: 200,
      restingHr: 50,
      lthr: 180
    } as any)
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(56)

    state.profile = { lthr: 150 }
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(67)
    state.profile = { lthr: 150, maxHr: 180 }
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(77)
    state.profile = { lthr: 150, maxHr: 180, restingHr: 70 }
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(73)
    state.profile = { lthr: 150, maxHr: 180, restingHr: 70, isDefault: true }
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(77)
  })

  it.each([
    ['an estimate', { tss: 36, tssEstimate: 36 }, true],
    [
      'an estimate on a workout the athlete created',
      { source: 'manual', tss: 36, tssEstimate: 36 },
      true
    ],
    [
      'one the athlete typed there',
      { source: 'manual', tss: 100, tssEstimate: 36, ftp: 200 },
      false
    ],
    [
      'one the athlete corrected',
      { tss: 36, tssEstimate: 36, manuallyEditedFields: ['tss'] },
      false
    ],
    ['one of our calculation', { tss: 100, ftp: 200 }, true],
    ['one of the device with the same value', { tss: 100 }, false],
    ['one of the device', { tss: 90, ftp: 200 }, false],
    ['one of Intervals.icu', { source: 'intervals', tss: 100, trainingLoad: 100, ftp: 200 }, false],
    ['the score of Strava', { source: 'strava', tss: 80, rawJson: { suffer_score: 80 } }, false],
    ['none', {}, false]
  ])('knows whether we worked out %s', async (_name, loads, expected) => {
    Object.assign(state, { datedFtp: 200, loads })
    expect(await isDerivedTSS(await stored())).toBe(expected)
  })

  it.each([
    ['of a file without one', 'fit_file', { trainingStressScore: null }, 100, true],
    ['of a file with an empty one', 'garmin', { trainingStressScore: 0 }, 100, true],
    ['of a file with one', 'fit_file', { trainingStressScore: 100 }, 100, false],
    ['of a file without a summary', 'fit_file', undefined, 100, false],
    ['of a summary beside the file', 'rouvy', { trainingStressScore: null }, 100, false],
    ['that is another one', 'fit_file', { trainingStressScore: null }, 90, false]
  ])(
    'knows whether we worked out the load of a run %s',
    async (_name, source, sessionSummary, tss, expected) => {
      Object.assign(state, {
        profile: { ftp: 200, types: ['Run'] },
        extrasMeta: { sessionSummary },
        loads: { type: 'Run', source, tss }
      })
      expect(await isDerivedTSS(await stored())).toBe(expected)
      Object.assign(state, { profile: null, extrasMeta: null })
    }
  )

  const changeBeforeSave = (loads: object) =>
    vi.mocked(prisma.workout.update).mockImplementationOnce((async () => {
      Object.assign(state.loads, loads)
      throw Object.assign(new Error('No record found'), { code: 'P2025' })
    }) as any)

  it.each([
    ['entered', { tss: 0, manuallyEditedFields: ['tss', 'trainingLoad'] }, 0],
    ['cleared', { tss: null }, null],
    ['worked out by another request', { tss: 72, tssEstimate: 72 }, 72]
  ])('leaves a load alone that was %s meanwhile', async (_name, loads, expected) => {
    Object.assign(state, {
      watts: null,
      heartrate: [],
      loads: { durationSec: 7200, tss: 36, tssEstimate: 36 }
    })
    vi.mocked(prisma.workout.update).mockClear()
    changeBeforeSave(loads)
    expect((await recalculateDerivedTSS('w-1', 'user-1')).tss).toBe(expected)
    expect(vi.mocked(prisma.workout.update).mock.calls.map(([call]) => call.where)).toEqual([
      expect.objectContaining({ id: 'w-1', tss: 36, durationSec: 7200 })
    ])
  })

  it('keeps the import rate after correcting the length of a Hevy session', async () => {
    Object.assign(state, {
      watts: null,
      heartrate: [],
      loads: { type: 'WeightTraining', source: 'hevy', durationSec: 5400, tss: 40, tssEstimate: 40 }
    })
    expect((await recalculateDerivedTSS('w-1', 'user-1')).tss).toBe(60)
  })

  it.each([
    ['another load', { tss: 90, trainingLoad: 90 }],
    ['the same load as our estimate', { tss: 36, trainingLoad: 36 }]
  ])('keeps %s that a provider sent before the first attempt', async (_name, loads) => {
    state.loads = {
      durationSec: 7200,
      tssEstimate: 36,
      manuallyEditedFields: ['durationSec', 'pendingLoad'],
      ...loads
    }
    vi.mocked(prisma.workout.update).mockClear()
    expect((await recalculateDerivedTSS('w-1', 'user-1')).tss).toBe(loads.tss)
    expect(prisma.workout.update).not.toHaveBeenCalled()
  })

  it('works it out once more when the heart rate changed meanwhile', async () => {
    Object.assign(state, {
      watts: null,
      heartrate: [],
      loads: { durationSec: 3600, averageHr: 120 }
    })
    vi.mocked(prisma.workout.update).mockClear()
    changeBeforeSave({ averageHr: 160 })
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(71)
    const [first] = vi.mocked(prisma.workout.update).mock.calls
    expect(first![0].where).toMatchObject({ averageHr: 120, durationSec: 3600 })
  })

  it('works it out once more when the duration changed meanwhile', async () => {
    state.loads = { durationSec: 7200, tss: 36, tssEstimate: 36 }
    changeBeforeSave({ durationSec: 10_800 })
    expect((await recalculateDerivedTSS('w-1', 'user-1')).tss).toBe(108)
  })

  it('saves a load only for the date it was worked out for', async () => {
    vi.mocked(prisma.workout.update).mockClear()
    state.loads = { durationSec: 7200, tss: 36, tssEstimate: 36 }
    await recalculateDerivedTSS('w-1', 'user-1')
    expect(vi.mocked(prisma.workout.update).mock.calls[0]![0].where).toMatchObject({
      date: new Date('2024-05-01T00:00:00Z')
    })
  })

  it('keeps a 0 that was entered during the first calculation', async () => {
    state.loads = { durationSec: 3600 }
    vi.mocked(prisma.workout.update).mockClear()
    changeBeforeSave({ tss: 0, manuallyEditedFields: ['tss'] })
    expect(await normalizeTSS('w-1', 'user-1')).toMatchObject({ tss: 0, source: 'manual' })
    expect(prisma.workout.update).toHaveBeenCalledOnce()
  })

  it('works a load of our own out again for another duration', async () => {
    vi.mocked(prisma.workout.update).mockClear()
    Object.assign(state, {
      watts: null,
      loads: { source: 'manual', durationSec: 7200, tss: 36, tssEstimate: 36 }
    })
    expect((await recalculateDerivedTSS('w-1', 'user-1')).tss).toBe(72)
    expect(saved()).toMatchObject({ tss: 72, tssEstimate: 72 })

    // A hike of 15 hours
    state.loads = { durationSec: 54_000, tss: 490, tssEstimate: 490 }
    expect((await recalculateDerivedTSS('w-1', 'user-1')).tss).toBe(540)
    expect(saved()).toMatchObject({ tss: 540, tssEstimate: 540 })
    state.loads = { durationSec: 54_000, tss: 540, tssEstimate: 540 }
    expect((await normalizeTSS('w-1', 'user-1')).tss).toBe(540)
  })
})

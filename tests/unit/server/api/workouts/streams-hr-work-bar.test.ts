import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HR_WORK_BAR_FRACTION_OF_LTHR,
  HR_WORK_BAR_FRACTION_OF_MAX_HR
} from '../../../../../server/utils/interval-detection'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  return error
})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context?.params?.[key])

const mocks = vi.hoisted(() => ({
  workoutFindFirst: vi.fn(),
  findRecordings: vi.fn(),
  findByWorkoutId: vi.fn(),
  updateMetadata: vi.fn(async () => ({})),
  getForActivityType: vi.fn(),
  // `detectIntervals` is spied so the exact work bar and zone refs the endpoint hands it can
  // be asserted; `resolveHrWorkThreshold` stays real so the assertion exercises the shared
  // helper rather than a re-implementation of it.
  detectIntervals: vi.fn((..._args: any[]) => [] as any[])
}))

const { workoutFindFirst, findByWorkoutId, getForActivityType, detectIntervals } = mocks

vi.stubGlobal('prisma', {
  workout: { findFirst: mocks.workoutFindFirst, findMany: mocks.findRecordings }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: mocks.findRecordings } }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findByWorkoutId: mocks.findByWorkoutId,
    updateMetadata: mocks.updateMetadata
  }
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: mocks.getForActivityType }
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))

vi.mock('../../../../../server/utils/interval-detection', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../../server/utils/interval-detection')>()
  return { ...actual, detectIntervals: mocks.detectIntervals }
})

const TIME = Array.from({ length: 60 }, (_, i) => i)
const HEARTRATE = TIME.map((_, i) => (i < 30 ? 120 : 165))

function makeWorkout(user: Record<string, unknown>) {
  return {
    id: 'workout-1',
    userId: 'user-1',
    type: 'Run',
    maxHr: 178,
    user: { ftp: null, distanceUnits: 'Kilometers', ...user }
  }
}

function makeStream() {
  return {
    workoutId: 'workout-1',
    time: TIME,
    heartrate: HEARTRATE,
    lapSplits: [{ lap: 1, distance: 1000, time: 300, paceSeconds: 300 }]
  }
}

// The LAST heart-rate detection is the endpoint's own. Since CW-436 the endpoint also
// builds the v2 analysis facts (to gate the pacing verdict on session shape), and that
// builder runs its own interval detection over the same streams -- so the first
// heart-rate call is the builder's, not the one under test here.
function hrCall() {
  return detectIntervals.mock.calls.filter((call: any[]) => call[2] === 'heartrate').at(-1)
}

describe('GET /api/workouts/[id]/streams heart-rate work bar (CW-418)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findByWorkoutId.mockResolvedValue(makeStream())
    getForActivityType.mockResolvedValue(null)
  })

  it('derives the work bar from the profile LTHR when the athlete has one on file', async () => {
    workoutFindFirst.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))

    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    const call = hrCall()
    expect(call).toBeDefined()
    expect(call![3]).toBe(165 * HR_WORK_BAR_FRACTION_OF_LTHR)
  })

  it('uses heart rate when the other streams have only zeros', async () => {
    const zeros = TIME.map(() => 0)
    workoutFindFirst.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))
    findByWorkoutId.mockResolvedValue({ ...makeStream(), watts: zeros, velocity: zeros })

    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    expect(detectIntervals.mock.calls.at(-1)![2]).toBe('heartrate')
  })

  it('prefers the sport settings LTHR over the user record', async () => {
    workoutFindFirst.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))
    getForActivityType.mockResolvedValue({ lthr: 150, maxHr: 185 })

    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    expect(hrCall()![3]).toBe(150 * HR_WORK_BAR_FRACTION_OF_LTHR)
  })

  it('falls back to 0.7 * max HR unchanged when no LTHR is on file', async () => {
    workoutFindFirst.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: null }))

    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    expect(hrCall()![3]).toBe(190 * HR_WORK_BAR_FRACTION_OF_MAX_HR)
  })

  it('passes the profile refs as hrRefs so HR intervals can carry an intensity_zone', async () => {
    workoutFindFirst.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))

    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    expect(hrCall()![7]).toEqual({ lthr: 165, maxHr: 190 })
  })

  it('uses the same bar on the no-lapSplits downsampling branch', async () => {
    // Second detection call site in this endpoint: reached when the stream carries no
    // lapSplits and is long enough to be downsampled. It used to duplicate the inline
    // `maxHr * 0.7` too.
    const longTime = Array.from({ length: 2001 }, (_, i) => i)
    findByWorkoutId.mockResolvedValue({
      workoutId: 'workout-1',
      time: longTime,
      heartrate: longTime.map((_, i) => (i % 200 < 100 ? 120 : 165))
    })
    workoutFindFirst.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))

    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    const call = hrCall()
    expect(call).toBeDefined()
    expect(call![3]).toBe(165 * HR_WORK_BAR_FRACTION_OF_LTHR)
    expect(call![7]).toEqual({ lthr: 165, maxHr: 190 })
  })
})

describe('GET /api/workouts/[id]/streams downsampling (CW-1343)', () => {
  it.each([
    ['with laps', makeStream().lapSplits],
    ['without laps', undefined]
  ])('keeps the first and the last sample of a long recording %s', async (_name, lapSplits) => {
    const time = Array.from({ length: 3601 }, (_, i) => i)
    findByWorkoutId.mockResolvedValue({ workoutId: 'workout-1', time, heartrate: time, lapSplits })
    getForActivityType.mockResolvedValue(null)
    workoutFindFirst.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))

    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    const stream: any = await mod.default({ context: { params: { id: 'workout-1' } } } as any)

    expect(stream.time).toHaveLength(2000)
    expect([stream.time[0], stream.time.at(-1)]).toEqual([0, 3600])
    expect(stream.heartrate.at(-1)).toBe(3600)
    expect(stream._debugDownsampling.sampledIndexPreview.last.at(-1)).toBe(3600)
  })
})

it.each([true, false])(
  'maps intervals and climbs to returned samples with splits=%s',
  async (splits) => {
    const time = Array.from({ length: 3999 }, (_, i) => i)
    workoutFindFirst.mockResolvedValue(makeWorkout({ lthr: 165 }))
    findByWorkoutId.mockResolvedValue({
      ...makeStream(),
      time,
      lapSplits: splits ? makeStream().lapSplits : null,
      heartrate: time.map(() => 140),
      distance: time.map((t) => t * 5),
      altitude: time.map((t) => t * 0.4)
    })
    detectIntervals.mockReturnValue([{ start_index: 3000, end_index: 3998 }])
    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    const stream: any = await mod.default({ context: { params: { id: 'workout-1' } } } as any)
    expect.soft(stream.detectedIntervals[0]).toMatchObject({ start_index: 1500, end_index: 1999 })
    expect(stream.detectedClimbs[0].end_index).toBe(1999)
  }
)
it('detects pace segments on a short run without laps', async () => {
  workoutFindFirst.mockResolvedValue(makeWorkout({}))
  findByWorkoutId.mockResolvedValue({ time: TIME, velocity: TIME.map(() => 4) })
  const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
  const stream: any = await mod.default({ context: { params: { id: 'workout-1' } } } as any)
  expect(stream.detectedIntervals).toBeDefined()
  expect(detectIntervals.mock.calls.at(-1)?.[2]).toBe('pace')
})

describe('GET /api/workouts/[id]/streams times in zones', () => {
  const zones = [
    { name: 'Z1', min: 0, max: 200 },
    { name: 'Z2', min: 201, max: 999 }
  ]
  const load = async (stream: Record<string, unknown>) => {
    vi.clearAllMocks()
    detectIntervals.mockReturnValue([])
    workoutFindFirst.mockResolvedValue(makeWorkout({}))
    getForActivityType.mockResolvedValue({ hrZones: zones, powerZones: zones })
    findByWorkoutId.mockResolvedValue({ workoutId: 'workout-1', ...stream })
    const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
    return (await mod.default({ context: { params: { id: 'workout-1' } } } as any)) as any
  }

  it('counts power in the zones it returns, not in those of the stored times', async () => {
    const stream = await load({
      time: TIME,
      watts: TIME.map(() => 180),
      powerZoneTimes: [0, 60]
    })

    expect(stream.powerZones).toEqual(zones)
    expect(stream.powerZoneTimes).toEqual([expect.any(Number), 0])
    expect(stream.powerZoneTimes[0]).toBeGreaterThan(50)
  })

  it('leaves stored times alone when the workout has no readings', async () => {
    const stream = await load({
      time: [],
      heartrate: [],
      watts: [],
      hrZoneTimes: [600, 300],
      powerZoneTimes: null
    })

    expect(stream.hrZoneTimes).toEqual([600, 300])
    expect(mocks.updateMetadata).not.toHaveBeenCalled()
  })
})

it('does not lose every second effort when a recording is shortened', async () => {
  const time = Array.from({ length: 3999 }, (_, i) => i)
  getForActivityType.mockResolvedValue(null)
  detectIntervals.mockReturnValue([])
  workoutFindFirst.mockResolvedValue({ ...makeWorkout({}), type: 'Ride' })
  findByWorkoutId.mockResolvedValue({
    time,
    watts: time.map((t) => (t % 2 ? 300 : 100)),
    heartrate: time.map((t) => (t % 2 ? 0 : 150))
  })
  const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
  const stream: any = await mod.default({ context: { params: { id: 'workout-1' } } } as any)

  expect(stream.watts).toHaveLength(2000)
  expect(new Set(stream.watts.slice(1, -1))).toEqual(new Set([200]))
  expect(new Set(stream.heartrate)).toEqual(new Set([150]))
})

it('returns the recorded laps when the provider sent them', async () => {
  const lap = { type: 'WORK', average_speed: 3, moving_time: 30 }
  detectIntervals.mockClear()
  getForActivityType.mockResolvedValue(null)
  workoutFindFirst.mockResolvedValue({
    ...makeWorkout({}),
    type: 'TrailRun',
    rawJson: {
      icu_intervals: [
        { ...lap, start_index: 0, end_index: 30, start_time: 0, end_time: 30 },
        { ...lap, start_index: 30, end_index: 61, start_time: 30, end_time: 60 },
        { ...lap, start_index: 90, end_index: 99, start_time: 90, end_time: 99 }
      ]
    }
  })
  findByWorkoutId.mockResolvedValue({ time: TIME, velocity: TIME.map(() => 3) })
  const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
  const stream: any = await mod.default({ context: { params: { id: 'workout-1' } } } as any)

  expect(
    stream.detectedIntervals.map((i: any) => [i.start_index, i.end_index, i.avg_pace])
  ).toEqual([
    [0, 29, 3],
    [30, 59, 3]
  ])
  // Without a plan there is nothing to compare the laps with
  expect(detectIntervals).not.toHaveBeenCalled()
})

it('looks for the steps of its own leg in the recording of a triathlon', async () => {
  const step = (name: string, sport: string) => ({
    name,
    sport,
    durationSeconds: 30,
    type: 'Active'
  })
  detectIntervals.mockReset().mockReturnValue([])
  getForActivityType.mockResolvedValue(null)
  mocks.findRecordings.mockResolvedValue([{ id: 'workout-1', type: 'Run', date: new Date() }])
  workoutFindFirst.mockResolvedValue({
    ...makeWorkout({ lthr: 165 }),
    plannedWorkoutId: 'brick',
    plannedWorkout: {
      id: 'brick',
      type: 'Brick',
      title: 'Bike and run',
      structuredWorkout: { steps: [step('Bike', 'Ride'), step('Run work', 'Run')] }
    }
  })
  findByWorkoutId.mockResolvedValue({ time: TIME, heartrate: HEARTRATE })
  const mod = await import('../../../../../server/api/workouts/[id]/streams.get')
  await mod.default({ context: { params: { id: 'workout-1' } } } as any)

  const used = JSON.stringify(detectIntervals.mock.calls)
  expect(used).toContain('Run work')
  expect(used).not.toContain('Bike')
})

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
  shareTokenFindUnique: vi.fn(),
  workoutFindUnique: vi.fn(),
  getForActivityType: vi.fn(),
  // Spied so the exact work bar and zone refs handed to the engine can be asserted;
  // `resolveHrWorkThreshold` stays real so the shared helper is what is under test.
  detectIntervals: vi.fn((..._args: any[]) => [] as any[])
}))

const { shareTokenFindUnique, workoutFindUnique, getForActivityType, detectIntervals } = mocks

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    shareToken: { findUnique: mocks.shareTokenFindUnique },
    workout: { findUnique: mocks.workoutFindUnique }
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: workout.__streams
  }))
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: mocks.getForActivityType }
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
    userId: 'owner-1',
    type: 'Run',
    maxHr: 178,
    ftp: null,
    user: { id: 'owner-1', ftp: null, ...user },
    __streams: { time: TIME, heartrate: HEARTRATE }
  }
}

function hrCall() {
  return detectIntervals.mock.calls.find((call: any[]) => call[2] === 'heartrate')
}

describe('GET /api/share/workouts/[token]/intervals heart-rate work bar (CW-418)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getForActivityType.mockResolvedValue(null)
    shareTokenFindUnique.mockResolvedValue({
      resourceType: 'WORKOUT',
      resourceId: 'workout-1',
      expiresAt: null
    })
  })

  it("derives the work bar from the OWNER's LTHR when one is on file", async () => {
    workoutFindUnique.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))

    const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    await mod.default({ context: { params: { token: 'share-token' } } } as any)

    expect(hrCall()![3]).toBe(165 * HR_WORK_BAR_FRACTION_OF_LTHR)
  })

  it("resolves the sport settings of the workout's OWNER, not of the link viewer", async () => {
    workoutFindUnique.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))
    getForActivityType.mockResolvedValue({ lthr: 150, maxHr: 185 })

    const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    await mod.default({ context: { params: { token: 'share-token' } } } as any)

    // The endpoint has no session user at all, so the only correct source is the owner id
    // carried by the workout record.
    expect(getForActivityType).toHaveBeenCalledWith('owner-1', 'Run')
    expect(hrCall()![3]).toBe(150 * HR_WORK_BAR_FRACTION_OF_LTHR)
  })

  it('falls back to 0.7 * max HR when the owner has no LTHR on file', async () => {
    workoutFindUnique.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: null }))

    const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    await mod.default({ context: { params: { token: 'share-token' } } } as any)

    expect(hrCall()![3]).toBe(190 * HR_WORK_BAR_FRACTION_OF_MAX_HR)
  })

  it('passes the owner refs as hrRefs so HR intervals can carry an intensity_zone', async () => {
    workoutFindUnique.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))

    const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    await mod.default({ context: { params: { token: 'share-token' } } } as any)

    expect(hrCall()![7]).toEqual({ lthr: 165, maxHr: 190 })
  })

  it.each(['Run', 'Ride'])(
    'uses heart rate when the other streams of a %s are zeros',
    async (type) => {
      const zeros = TIME.map(() => 0)
      workoutFindUnique.mockResolvedValue({
        ...makeWorkout({ maxHr: 190, lthr: 165 }),
        type,
        __streams: { time: TIME, heartrate: HEARTRATE, watts: zeros, velocity: zeros }
      })

      const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
      await mod.default({ context: { params: { token: 'share-token' } } } as any)

      expect(detectIntervals.mock.calls.map((call: any[]) => call[2])).toEqual(['heartrate'])
    }
  )

  it('keeps the owner HR profile out of the public response', async () => {
    workoutFindUnique.mockResolvedValue(makeWorkout({ maxHr: 190, lthr: 165 }))
    getForActivityType.mockResolvedValue({ lthr: 150, maxHr: 185, hrZones: [{ min: 100 }] })

    const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    const result: any = await mod.default({ context: { params: { token: 'share-token' } } } as any)

    for (const denied of ['user', 'userId', 'lthr', 'maxHr', 'hrZones', 'sportSettings']) {
      expect(result).not.toHaveProperty(denied)
    }
    // The whole serialized payload must not carry the athlete's HR references either.
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('lthr')
    expect(serialized).not.toContain('owner-1')
  })

  it('shows the laps of the provider that the owner sees, without their names', async () => {
    const lap = (start: number, type: string, name: string) => ({
      start_index: start,
      end_index: start + 20,
      start_time: start,
      end_time: start + 20,
      type,
      label: name
    })
    workoutFindUnique.mockResolvedValue({
      ...makeWorkout({ maxHr: 190, lthr: 165 }),
      rawJson: {
        icu_intervals: [
          lap(0, 'WORK', 'Private 1'),
          lap(20, 'RECOVERY', ''),
          lap(40, 'WORK', 'Private 2')
        ]
      }
    })

    const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    const result = await mod.default({ context: { params: { token: 'share-token' } } } as any)

    expect(result.intervals).toHaveLength(3)
    expect(JSON.stringify(result)).not.toContain('Private')
    expect(result).not.toHaveProperty('audit')
  })
})

describe('GET /api/share/workouts/[token]/intervals measurements', () => {
  const load = async (workout: Record<string, unknown>) => {
    vi.clearAllMocks()
    getForActivityType.mockResolvedValue(null)
    shareTokenFindUnique.mockResolvedValue({
      resourceType: 'WORKOUT',
      resourceId: 'workout-1',
      expiresAt: null
    })
    workoutFindUnique.mockResolvedValue({ ...makeWorkout({ ftp: 250 }), ...workout })
    const mod = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    return (await mod.default({ context: { params: { token: 'share-token' } } } as any)) as any
  }

  it('says nothing about the drift of a short ride', async () => {
    const time = Array.from({ length: 300 }, (_, i) => i)
    const result = await load({
      type: 'Ride',
      __streams: { time, watts: time.map(() => 200), heartrate: time.map(() => 140) }
    })
    expect(result.advanced.decoupling).toBeNull()
  })

  it('shows the depletion without the reserve from the profile of the owner', async () => {
    const time = Array.from({ length: 700 }, (_, i) => i)
    const ride = {
      type: 'Ride',
      __streams: { time, watts: time.map((t) => (t < 60 ? 350 : 100)) }
    }
    const withDefault = await load(ride)
    const result = await load({ ...ride, wPrime: 13_700 })
    expect(result.advanced.wPrime).toEqual(withDefault.advanced.wPrime)
    expect(result.advanced.wPrime.maxDepletion).toBeCloseTo(6000)
  })

  it('shows the recorded laps, without their names', async () => {
    const lap = { type: 'WORK', average_speed: 3, label: 'Private name' }
    const result = await load({
      type: 'TrailRun',
      rawJson: {
        icu_intervals: [
          { ...lap, start_index: 0, end_index: 30, start_time: 0, end_time: 30 },
          { ...lap, start_index: 30, end_index: 60, start_time: 30, end_time: 60 }
        ]
      },
      __streams: { time: TIME, velocity: TIME.map(() => 3) }
    })
    expect(result.detectionMetric).toBe('intervals.icu')
    expect(result.intervals).toHaveLength(2)
    expect(JSON.stringify(result)).not.toContain('Private name')
  })
})

describe('shared activity without a threshold of its sport (CW-1406)', () => {
  it.each([
    ['Run', null],
    ['Ride', 250]
  ])('shows for a %s the threshold %s', async (type, ftp) => {
    vi.clearAllMocks()
    getForActivityType.mockResolvedValue({ ftp: 250, isDefault: true })
    shareTokenFindUnique.mockResolvedValue({ resourceType: 'WORKOUT', resourceId: 'workout-1' })
    const watts = TIME.map(() => 300)
    workoutFindUnique.mockResolvedValue({
      ...makeWorkout({ ftp: 250 }),
      type,
      __streams: { time: TIME, watts }
    })
    const event = { context: { params: { token: 'share-token' } } } as any

    const intervals = await import('../../../../../server/api/share/workouts/[token]/intervals.get')
    const curve = await import('../../../../../server/api/share/workouts/[token]/power-curve.get')

    expect((await intervals.default(event)).advanced!.ftpUsed).toBe(ftp)
    expect((await curve.default(event)).summary!.currentFTP).toBe(ftp)
    if (type === 'Run') expect(getForActivityType).toHaveBeenCalledWith('owner-1', 'Run')
  })
})

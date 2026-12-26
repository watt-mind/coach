import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extractFitExtrasMeta, extractFitStreams } from '../../../../server/utils/fit'
import { prisma } from '../../../../server/utils/db'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'
import {
  calculateWorkoutStress,
  previewStressRecalculation,
  recalculateStressAfterDate,
  recalculateStressAfterMove,
  recalculateStressAfterRecentChanges,
  scheduleLoadsAfterDateChange,
  scheduleStressRecalculation
} from '../../../../server/utils/calculate-workout-stress'
import { userRepository } from '../../../../server/utils/repositories/userRepository'
import { workoutStreamRepository } from '../../../../server/utils/repositories/workoutStreamRepository'
import { normalizeTSS } from '../../../../server/utils/normalize-tss'
import {
  backfillPMCMetrics,
  calculateATL,
  calculateCTL,
  calculatePMCForDateRange
} from '../../../../server/utils/training-stress'

const db = vi.hoisted(() => ({ workouts: [] as any[], bulkUpdates: 0 }))
const redis = vi.hoisted(() => new Set<string>())
const tasks = vi.hoisted(() => ({ driver: 'redis' }))

vi.mock('../../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (value === null || typeof value !== 'object') return row[key] === value
      if ('not' in value) return row[key] !== value.not
      // Like SQL: nothing compares with a missing value.
      if (row[key] == null) return false
      return (
        (!value.gte || row[key] >= value.gte) &&
        (!value.lt || row[key] < value.lt) &&
        (!value.lte || row[key] <= value.lte)
      )
    })
  const find = (where: any, descending = false) => {
    const rows = db.workouts
      .filter((row) => matches(row, where))
      .sort((a, b) => a.date - b.date || a.id.localeCompare(b.id))
    return (descending ? rows.reverse() : rows).map((row) => ({ ...row }))
  }
  const client: any = {
    workout: {
      findUnique: vi.fn(async ({ where }) => find(where)[0] ?? null),
      findFirst: vi.fn(
        async ({ where, orderBy }) => find(where, [orderBy].flat()[0]?.date === 'desc')[0] ?? null
      ),
      findMany: vi.fn(async ({ where }) => find(where)),
      update: vi.fn(async ({ where, data }) =>
        Object.assign(
          db.workouts.find((row) => row.id === where.id),
          data
        )
      )
    },
    wellness: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) },
    $queryRaw: vi.fn(async (_sql: TemplateStringsArray, ids: string[]) =>
      db.workouts
        .filter((row) => ids.includes(row.id))
        .filter(({ rawJson }) => [rawJson?.icu_ctl, rawJson?.icu_atl].every(Number.isFinite))
        .map(({ id, rawJson }) => ({ id, ctl: rawJson.icu_ctl, atl: rawJson.icu_atl }))
    ),
    $executeRaw: vi.fn(async (sql: TemplateStringsArray, value: string) => {
      if (!sql.join('').includes('UPDATE "Workout"')) return 0
      db.bulkUpdates++
      for (const { id, ctl, atl } of JSON.parse(value)) {
        Object.assign(
          db.workouts.find((row) => row.id === id),
          { ctl, atl }
        )
      }
    })
  }
  client.$transaction = vi.fn(async (run: any) => run(client))
  return { prisma: client }
})

vi.mock('../../../../server/utils/repositories/userRepository', () => ({
  userRepository: {
    findFtpForDate: vi.fn(async () => null),
    getAltitudeForDate: vi.fn(async () => 0)
  }
}))

vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findByWorkoutId: vi.fn(async () => null) }
}))

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  getTaskDriver: () => tasks.driver
}))
vi.mock('../../../../server/utils/queue', () => ({
  getRedisConnection: () => ({
    sadd: async (_key: string, change: string) => redis.add(change),
    srem: async (_key: string, ...changes: string[]) =>
      changes.forEach((change) => redis.delete(change)),
    smembers: async () => [...redis],
    expire: async () => 1
  })
}))

vi.mock('../../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn(async () => ({ tss: null }))
}))

function add(id: string, date: string, tss: number | null, overrides: Record<string, any> = {}) {
  db.workouts.push({
    id,
    userId: 'user-1',
    date: new Date(date.includes('T') ? date : `${date}T12:00:00.000Z`),
    tss,
    trimp: null,
    ctl: null,
    atl: null,
    source: 'strava',
    rawJson: null,
    isDuplicate: false,
    ...overrides
  })
}

function loads(id: string) {
  const { ctl, atl } = db.workouts.find((row) => row.id === id)
  return { ctl, atl }
}

function afterDays(start: { ctl: number; atl: number }, dailyTss: number[]) {
  return dailyTss.reduce(
    ({ ctl, atl }, tss) => ({ ctl: calculateCTL(ctl, tss), atl: calculateATL(atl, tss) }),
    start
  )
}

const base = { ctl: 70, atl: 70 }
const stale = { ctl: 1, atl: 2 }

/** Both paths must store the same values for the day of workout 'x'. */
const paths = {
  single: () => calculateWorkoutStress('x', 'user-1'),
  bulk: () =>
    recalculateStressAfterDate('user-1', db.workouts.find((row) => row.id === 'x').date as Date)
}

describe('calculate-workout-stress', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.workouts = []
    db.bulkUpdates = 0
    redis.clear()
    tasks.driver = 'redis'
  })

  it('derives no load from power when no FTP is known (CW-1160)', async () => {
    const watts = Array(3600).fill(200)
    vi.mocked(workoutStreamRepository.findByWorkoutId).mockResolvedValue({ watts } as any)
    add('x', '2026-03-10', null)

    await calculateWorkoutStress('x', 'user-1')
    expect(db.workouts[0]).toMatchObject({ tss: null, ctl: 0 })

    // Nor from one that makes it a load that nobody can reach (CW-1352)
    vi.mocked(userRepository.findFtpForDate).mockResolvedValueOnce(50)
    await calculateWorkoutStress('x', 'user-1')
    expect(db.workouts[0]).toMatchObject({ tss: null, ctl: 0 })

    vi.mocked(userRepository.findFtpForDate).mockResolvedValueOnce(200)
    await calculateWorkoutStress('x', 'user-1')
    expect(db.workouts[0]).toMatchObject({
      tss: 100,
      ftp: 200,
      normalizedPower: 200,
      intensity: 1
    })
  })

  it.each([
    { source: 'rouvy', trainingLoad: 36 },
    { source: 'intervals', rawJson: { tss: 36 } },
    { source: 'intervals', manuallyEditedFields: ['tss'] }
  ])('keeps a confirmed score equal to a previous estimate (%o)', async (confirmed) => {
    add('x', '2026-03-10', 36, { tssEstimate: 36, durationSec: 3600, type: 'Ride', ...confirmed })
    await calculateWorkoutStress('x', 'user-1')
    expect(userRepository.findFtpForDate).not.toHaveBeenCalled()
    expect(db.workouts[0]).toMatchObject({ tss: 36, ...afterDays({ ctl: 0, atl: 0 }, [36]) })
  })

  it('reads a workout again that changed while its load was worked out (CW-1423)', async () => {
    const watts = Array(3600).fill(200)
    vi.mocked(workoutStreamRepository.findByWorkoutId).mockResolvedValueOnce({ watts } as any)
    vi.mocked(userRepository.findFtpForDate).mockResolvedValueOnce(200)
    add('x', '2026-03-10', null)
    vi.mocked(prisma.workout.update).mockRejectedValueOnce(
      Object.assign(new Error('No record found'), { code: 'P2025' })
    )

    await calculateWorkoutStress('x', 'user-1')

    expect(db.workouts[0].tss).toBeNull()
    expect(normalizeTSS).toHaveBeenCalledExactlyOnceWith('x', 'user-1', false)
  })

  it('replaces an estimate once there is power, with the FTP of the sport (CW-1392)', async () => {
    const watts = Array(3600).fill(200)
    vi.mocked(workoutStreamRepository.findByWorkoutId)
      .mockResolvedValueOnce({ watts } as any)
      .mockResolvedValueOnce({ watts } as any)
    vi.mocked(userRepository.findFtpForDate).mockResolvedValueOnce(200)
    add('x', '2026-03-10', 36, { tssEstimate: 36, durationSec: 3600, type: 'Ride' })
    add('y', '2026-03-11', 36, { durationSec: 3600, type: 'Ride' })

    await calculateWorkoutStress('x', 'user-1')
    await calculateWorkoutStress('y', 'user-1')

    expect(db.workouts.map(({ tss }) => tss)).toEqual([100, 36])
    expect(userRepository.findFtpForDate).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      db.workouts[0].date,
      'Ride'
    )
    vi.mocked(workoutStreamRepository.findByWorkoutId).mockReset()
  })

  it.each([
    [140, 0],
    [200, 1]
  ])('calculates a load instead of taking %i from Strava for an hour: %i', async (trimp, calls) => {
    add('x', '2026-03-10', null, { trimp, durationSec: 3600 })
    await calculateWorkoutStress('x', 'user-1')
    expect(normalizeTSS).toHaveBeenCalledTimes(calls)
  })

  describe('load from power', () => {
    const derive = async (streams: { watts: number[]; time?: number[] }, workout = {}) => {
      db.workouts = []
      vi.mocked(workoutStreamRepository.findByWorkoutId).mockResolvedValueOnce(streams as any)
      vi.mocked(userRepository.findFtpForDate).mockResolvedValueOnce(200)
      add('x', '2026-03-10', null, workout)
      await calculateWorkoutStress('x', 'user-1')
      return db.workouts[0].tss
    }
    const hour = { durationSec: 3600 }
    // One hour at FTP is 100 TSS by definition.
    const everyFiveSeconds = {
      watts: Array(720).fill(200),
      time: Array.from({ length: 720 }, (_, i) => i * 5)
    }

    it('does not depend on how often the device records', async () => {
      expect(await derive(everyFiveSeconds, hour)).toBe(100)
    })

    it('takes the duration from the samples when the workout has none', async () => {
      // The last sample counts for one second: 3596 s / 3600 s
      expect(await derive(everyFiveSeconds)).toBe(99.9)
    })

    it('uses the normalized power of the device', async () => {
      // (220 / 200)^2 = 1.21
      expect(await derive(everyFiveSeconds, { ...hour, normalizedPower: 220 })).toBe(121)
    })

    describe('of a power meter that did not measure everything', () => {
      const rideOf = (records: object[]) => {
        const samples = records.map((record, i) => ({
          timestamp: new Date(i * 1000),
          elapsed_time: i,
          ...record
        }))
        return {
          ...extractFitStreams(samples),
          extrasMeta: extractFitExtrasMeta({ records: samples } as any)
        }
      }
      const seconds = (count: number, record: object) => Array<object>(count).fill(record)

      it.each([
        ['stopped recording', []],
        ['was off', seconds(3540, { cadence: 90 })]
      ])('does not take a minute for the whole hour when it %s', async (_name, rest) => {
        const ride = rideOf([...seconds(60, { power: 280 }), ...rest])
        expect(await derive(ride, hour)).toBeNull()
        expect(await derive(ride, { ...hour, normalizedPower: 280 })).toBeNull()
        expect(normalizeTSS).toHaveBeenCalled()
      })

      it('does not take half an hour for the whole hour when nothing else was recorded', async () => {
        const half = seconds(1800, { power: 200, cadence: 85 })
        expect(await derive(rideOf(half), hour)).toBeNull()
        expect(await derive(rideOf([...half, ...seconds(1800, {})]), hour)).toBeNull()
      })

      it('does not take a meter that died on the road for one that is silent downhill', async () => {
        const half = seconds(1810, { power: 200, cadence: 85, speed: 9 })
        expect(await derive(rideOf([...half, ...seconds(1790, { speed: 9 })]), hour)).toBeNull()
      })

      it.each([{ speed: 15 }, {}])('allows silence without pedalling (%o)', async (rest) => {
        const part = [...seconds(240, { power: 200, cadence: 85 }), ...seconds(360, rest)]
        const ride = rideOf(Array(6).fill(part).flat())
        expect(await derive(ride, hour)).toBeGreaterThan(0)
      })

      it('goes by the readings alone when only those were stored', async () => {
        const extrasMeta = { powerReadings: { readingSec: 3600, stoppedSec: 0 } }
        expect(await derive({ ...everyFiveSeconds, extrasMeta } as any, hour)).toBe(100)
      })

      it.each([
        ['coasting', seconds(3000, { power: 0, speed: 12 })],
        ['silent stops', seconds(3000, { speed: 0 })]
      ])('goes by the power of a ride with much %s', async (_name, rest) => {
        const pedalling = seconds(3600 - rest.length, { power: 200, speed: 8, cadence: 85 })
        expect(await derive(rideOf([...pedalling, ...rest]), hour)).toBeGreaterThan(0)
      })
    })

    describe('of a meter that sends zeros while the athlete pedals (CW-1346)', () => {
      const seconds = (count: number, watts: number, cadence: number) =>
        Array.from({ length: count }, () => ({ watts, cadence }))
      const pedalled = (count: number, watts: number, cadence: number) =>
        Array.from({ length: count }, (_, i) => ({ watts, cadence: cadence + (i % 3) }))
      const deriveRide = (parts: { watts: number; cadence: number }[], extrasMeta?: object) =>
        derive(
          {
            watts: parts.map((part) => part.watts),
            cadence: parts.map((part) => part.cadence),
            time: parts.map((_, i) => i),
            extrasMeta
          } as any,
          hour
        )
      const times = <T>(count: number, part: T[]) => Array(count).fill(part).flat() as T[]

      it.each([undefined, { powerReadings: { readingSec: 3600, stoppedSec: 0, coastingSec: 0 } }])(
        'leaves the load to another source (%o)',
        async (extrasMeta) => {
          const failing = times(8, [...seconds(30, 200, 85), ...pedalled(420, 0, 85)])
          expect(await deriveRide(failing, extrasMeta)).toBeNull()
          expect(normalizeTSS).toHaveBeenCalled()
        }
      )

      it('keeps the power of a ride with long descents', async () => {
        const ride = times(8, [...seconds(30, 200, 85), ...seconds(420, 0, 0)])
        expect(await deriveRide(ride)).toBeGreaterThan(0)
      })

      it('keeps the power when the cadence sensor sticks on descents', async () => {
        const ride = times(8, [...seconds(240, 200, 85), ...seconds(210, 0, 85)])
        expect(await deriveRide(ride)).toBeGreaterThan(0)
      })

      it('allows a cadence that lags behind each time', async () => {
        const part = [...seconds(40, 200, 85), ...seconds(5, 0, 80), ...seconds(15, 0, 0)]
        expect(await deriveRide(times(60, part))).toBeGreaterThan(0)
      })
    })

    it('counts against a lower FTP at altitude, as normalizeTSS does', async () => {
      vi.mocked(userRepository.getAltitudeForDate).mockResolvedValueOnce(2500)
      // (200 / 180)^2 = 1.235
      expect(await derive(everyFiveSeconds, hour)).toBe(123.5)
    })

    it('leaves a training load of the provider to normalizeTSS', async () => {
      expect(await derive(everyFiveSeconds, { ...hour, trainingLoad: 70 })).toBeNull()
      expect(normalizeTSS).toHaveBeenCalled()
      vi.mocked(workoutStreamRepository.findByWorkoutId).mockReset()
      vi.mocked(userRepository.findFtpForDate).mockReset()
    })

    it('weights irregular samples by their time', async () => {
      // 30 min at 100 W, one sample a second, then 30 min at 300 W, one every ten seconds
      const watts = [...Array(1800).fill(100), ...Array(180).fill(300)]
      const time = watts.map((_, i) => (i < 1800 ? i : 1800 + (i - 1800) * 10))

      // NP = ((100^4 + 300^4) / 2)^(1/4) = 253 W, so (253 / 200)^2 = 1.60
      expect(Math.round(await derive({ watts, time }, hour))).toBe(160)
    })
  })

  describe.each(['single', 'bulk'] as const)('%s path', (path) => {
    it('decays the loads on each rest day', async () => {
      add('base', '2026-03-01', 50, base)
      add('x', '2026-03-08', 70, stale)

      await paths[path]()

      expect(loads('x')).toEqual(afterDays(base, [0, 0, 0, 0, 0, 0, 70]))
      expect(loads('base')).toEqual(base)
    })

    it('updates once per UTC day from the summed TSS of its non-duplicate workouts', async () => {
      add('base', '2026-03-01', 50, base)
      add('morning', '2026-03-02T00:00:00.000Z', 30, stale)
      add('copy', '2026-03-02', 500, { ...stale, isDuplicate: true })
      add('x', '2026-03-02T23:59:59.999Z', 40, stale)
      add('other', '2026-03-02', 900, { ...stale, userId: 'user-2' })

      await paths[path]()

      const expected = afterDays(base, [70])
      expect(loads('morning')).toEqual(expected)
      expect(loads('x')).toEqual(expected)
      expect(loads('copy')).toEqual(stale)
      expect(loads('other')).toEqual(stale)
    })

    it('counts workouts that have no loads yet since the last known day', async () => {
      add('base', '2026-03-01', 50, base)
      add('pending', '2026-03-03', 60)
      add('x', '2026-03-04', 70)

      await paths[path]()

      expect(loads('x')).toEqual(afterDays(base, [0, 60, 70]))
    })

    it('starts from zero without earlier workouts', async () => {
      add('x', '2026-03-04', 70, stale)

      await paths[path]()

      expect(loads('x')).toEqual(afterDays({ ctl: 0, atl: 0 }, [70]))
    })

    it('uses raw Intervals loads, including zero, as the values of their day', async () => {
      add('base', '2026-03-01', 0, base)
      add('raw', '2026-03-02T06:00:00.000Z', 0, {
        ...stale,
        source: 'intervals',
        rawJson: { icu_ctl: 0, icu_atl: 12 }
      })
      add('x', '2026-03-02', 0, stale)

      await paths[path]()

      expect(loads('raw')).toEqual({ ctl: 0, atl: 12 })
      expect(loads('x')).toEqual({ ctl: 0, atl: 12 })
    })

    it('keeps our loads when Intervals knows few of the workouts', async () => {
      for (let day = 10; day <= 28; day++) add(`w${day}`, `2026-02-${day}`, 30)
      await recalculateStressAfterDate('user-1', new Date('2026-02-10'))
      add('x', '2026-03-01', 40, { source: 'intervals', rawJson: { icu_ctl: 1.2, icu_atl: 5 } })

      await paths[path]()

      expect(loads('x')).toEqual(afterDays({ ctl: 0, atl: 0 }, [...Array(19).fill(30), 40]))
    })

    it('ignores a partial raw Intervals pair', async () => {
      add('base', '2026-03-01', 50, base)
      add('x', '2026-03-02', 40, { ...stale, source: 'intervals', rawJson: { icu_ctl: 99 } })

      await paths[path]()

      expect(loads('x')).toEqual(afterDays(base, [40]))
    })
  })

  it('carries recalculated loads and raw anchors through later days in one update', async () => {
    add('base', '2026-03-01', 50, base)
    add('a', '2026-03-02', 10, stale)
    add('b', '2026-03-04', null, stale)
    add('c', '2026-03-05', 30, {
      ...stale,
      source: 'intervals',
      rawJson: { icu_ctl: 55, icu_atl: 65 }
    })
    add('d', '2026-03-07', 40, stale)

    const count = await recalculateStressAfterDate('user-1', new Date('2026-03-02T18:00:00.000Z'))

    expect(count).toBe(4)
    expect(loads('a')).toEqual(afterDays(base, [10]))
    expect(loads('b')).toEqual(afterDays(base, [10, 0, 0]))
    expect(loads('c')).toEqual({ ctl: 55, atl: 65 })
    expect(loads('d')).toEqual(afterDays({ ctl: 55, atl: 65 }, [0, 40]))
    expect(db.bulkUpdates).toBe(1)

    await recalculateStressAfterDate('user-1', new Date('2026-03-02T18:00:00.000Z'))
    expect(db.bulkUpdates).toBe(1)
  })

  it('stores the values that the fitness chart calculates itself', async () => {
    add('a', '2026-03-01T23:30:00.000Z', 80)
    add('b', '2026-03-04T00:30:00.000Z', 60)
    add('c', '2026-03-04T20:00:00.000Z', 45)
    add('d', '2026-03-09', 100)
    const chart = () =>
      calculatePMCForDateRange(
        new Date('2026-03-01'),
        new Date('2026-03-10'),
        'user-1',
        0,
        0,
        prisma
      )
    const calculated = await chart()

    await recalculateStressAfterDate('user-1', new Date('2026-03-01'))

    expect(await chart()).toEqual(calculated)
    expect(loads('d')).toEqual({ ctl: calculated[8]!.ctl, atl: calculated[8]!.atl })
  })

  it('gives a duplicate the loads of its day without counting it', async () => {
    add('base', '2026-03-01', 50, base)
    add('x', '2026-03-03', 70, { isDuplicate: true })

    const result = await calculateWorkoutStress('x', 'user-1')

    expect(result).toEqual(afterDays(base, [0, 0]))
    expect(loads('x')).toEqual(result)
  })

  it('counts a TSS that was derived for a workout without one', async () => {
    add('base', '2026-03-01', 50, base)
    add('x', '2026-03-02', null)
    vi.mocked(normalizeTSS).mockImplementationOnce(async (id) => {
      db.workouts.find((row) => row.id === id).tss = 36
      return { tss: 36, source: 'estimated', confidence: 'low' }
    })

    await calculateWorkoutStress('x', 'user-1')

    expect(loads('x')).toEqual(afterDays(base, [36]))
  })

  describe('days after an added workout', () => {
    const long = new Date('2026-01-01')

    it('are left to one debounced recalculation per athlete', async () => {
      add('base', '2026-03-01', 50, { ...base, updatedAt: long })
      add('old', '2026-03-10', 60, { ...stale, updatedAt: long })
      for (const day of [6, 4, 5]) {
        add(`new-${day}`, `2026-03-0${day}`, 40, { updatedAt: new Date() })
        await calculateWorkoutStress(`new-${day}`, 'user-1')
      }

      expect(loads('old')).toEqual(stale)
      expect(vi.mocked(dispatchTask).mock.calls).toEqual(
        Array(3).fill([
          'recalculate-training-load',
          { userId: 'user-1' },
          { debounce: { key: 'user-1', delaySec: 120 } }
        ])
      )

      await recalculateStressAfterRecentChanges('user-1')

      expect(loads('new-6')).toEqual(afterDays(base, [0, 0, 40, 40, 40]))
      expect(loads('old')).toEqual(afterDays(base, [0, 0, 40, 40, 40, 0, 0, 0, 60]))
      expect(loads('base')).toEqual(base)
    })

    it('are recalculated from the day in the job without Redis', async () => {
      tasks.driver = 'trigger'
      add('base', '2026-02-28', 50, { ...base, updatedAt: long })
      add('old', '2026-03-10', 60, { ...stale, updatedAt: long })

      await scheduleStressRecalculation('user-1', new Date('2026-03-02T00:00:00.000Z'))

      // The key names the month, so that a later request of it cannot ask for an earlier day
      const from = '2026-03-01T00:00:00.000Z'
      expect(dispatchTask).toHaveBeenCalledWith(
        'recalculate-training-load',
        { userId: 'user-1', from },
        { debounce: { key: 'user-1:2026-03', delaySec: 120 } }
      )
      expect(await recalculateStressAfterRecentChanges('user-1', new Date(from))).toBe(1)
      expect(loads('old')).toEqual(afterDays(base, [0, 0, 0, 0, 0, 0, 0, 0, 0, 60]))
    })

    it('are recalculated from the earliest change, however late the job runs', async () => {
      add('base', '2026-03-01', 50, { ...base, updatedAt: long })
      add('monday', '2026-03-02', 21, { updatedAt: long })
      add('tuesday', '2026-03-03', 42, { updatedAt: long })
      add('last', '2026-03-05', 60, { ...stale, updatedAt: long })
      await calculateWorkoutStress('monday', 'user-1')
      await calculateWorkoutStress('tuesday', 'user-1')
      Object.assign(db.workouts[2], stale)

      await recalculateStressAfterRecentChanges('user-1')

      expect(loads('tuesday')).toEqual(afterDays(base, [21, 42]))
      expect(loads('last')).toEqual(afterDays(base, [21, 42, 0, 60]))
      expect(redis.size).toBe(0)
      expect(await recalculateStressAfterRecentChanges('user-1')).toBe(0)
    })

    it('keep a change that arrives while the job runs', async () => {
      add('base', '2026-03-01', 50, { ...base, updatedAt: long })
      add('x', '2026-03-02', 21, { ...stale, updatedAt: long })
      await scheduleStressRecalculation('user-1', new Date('2026-03-02'))
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (run: any) => {
        const result = await run(prisma)
        db.workouts[1].tss = 70
        await scheduleStressRecalculation('user-1', new Date('2026-03-02'))
        return result
      })
      await recalculateStressAfterRecentChanges('user-1')
      expect(redis.size).toBe(1)

      await scheduleStressRecalculation('user-1', new Date('2026-03-20'))
      await recalculateStressAfterRecentChanges('user-1')

      expect(loads('x')).toEqual(afterDays(base, [70]))
    })

    it('are requested again when a recalculation fails', async () => {
      add('base', '2026-03-01', 50, { ...base, updatedAt: long })
      add('edited', '2026-03-02', 0, { ...stale, updatedAt: long })
      add('later', '2026-03-03', 42, { ...stale, updatedAt: long })
      const timeout = new Error('Transaction timed out')
      vi.mocked(prisma.$transaction).mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout)

      await expect(recalculateStressAfterDate('user-1', new Date('2026-03-02'))).rejects.toThrow(
        timeout
      )
      expect(dispatchTask).toHaveBeenCalledTimes(1)

      // The job itself is retried by the queue and must not ask for another one.
      await expect(recalculateStressAfterRecentChanges('user-1')).rejects.toThrow(timeout)
      expect(dispatchTask).toHaveBeenCalledTimes(1)
      await recalculateStressAfterRecentChanges('user-1')

      expect(loads('later')).toEqual(afterDays(base, [0, 42]))
    })

    it('need nothing when the workout is on the latest day', async () => {
      add('base', '2026-03-01', 50, base)
      add('x', '2026-03-02T08:00:00.000Z', 40)
      add('same-day', '2026-03-02T18:00:00.000Z', 40)

      await calculateWorkoutStress('x', 'user-1')

      expect(dispatchTask).not.toHaveBeenCalled()
    })

    it('are requested again when the job cannot be dispatched', async () => {
      vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('offline'))

      await scheduleStressRecalculation('user-1', new Date('2026-03-02'))

      expect(dispatchTask).toHaveBeenCalledTimes(2)
    })

    it.each([
      ['later', '2026-03-01T12:00:00Z', '2026-03-10T12:00:00Z', '2026-03-01T12:00:00Z'],
      ['earlier', '2026-03-10T12:00:00Z', '2026-03-01T12:00:00Z', '2026-03-01T12:00:00Z'],
      ['within its day', '2026-03-01T12:00:00Z', '2026-03-01T13:00:00Z', null]
    ])('start at the earlier day of a workout moved %s', async (_name, previous, date, from) => {
      await scheduleLoadsAfterDateChange('user-1', new Date(previous), new Date(date))

      expect(dispatchTask).toHaveBeenCalledTimes(from ? 1 : 0)
      if (from) {
        expect([...redis][0]).toContain(new Date(from).toISOString())
      }
    })

    it('do not fail the import when the recalculation cannot be scheduled', async () => {
      add('x', '2026-03-02', 40)
      add('old', '2026-03-10', 60, stale)
      vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('offline'))

      expect(await calculateWorkoutStress('x', 'user-1')).toEqual(
        afterDays({ ctl: 0, atl: 0 }, [40])
      )
    })
  })

  it('backfills once per calendar day', async () => {
    add('morning', '2026-03-02T08:00:00.000Z', 30, stale)
    add('evening', '2026-03-02T18:00:00.000Z', 40, stale)
    add('later', '2026-03-05', 50, stale)

    expect(await backfillPMCMetrics('user-1')).toBe(3)

    const zero = { ctl: 0, atl: 0 }
    expect(loads('morning')).toEqual(afterDays(zero, [70]))
    expect(loads('evening')).toEqual(afterDays(zero, [70]))
    expect(loads('later')).toEqual(afterDays(zero, [70, 0, 0, 50]))
  })

  it('previews a recalculation without writing', async () => {
    add('base', '2026-03-01', 50, base)
    add('x', '2026-03-02', 70, stale)

    const preview = await previewStressRecalculation('user-1', new Date('2026-03-02'))

    expect(preview).toMatchObject({ ...afterDays(base, [70]), changedCount: 1 })
    expect(loads('x')).toEqual(stale)
    expect(db.bulkUpdates).toBe(0)
  })

  it('recalculates from the old day when a workout moves to a later one', async () => {
    add('base', '2026-03-01', 50, base)
    add('between', '2026-03-03', 40, stale)
    add('moved', '2026-03-05', 70, stale)

    await recalculateStressAfterMove('user-1', new Date('2026-03-02'), new Date('2026-03-05'))

    expect(loads('between')).toEqual(afterDays(base, [0, 40]))
  })

  it.each(['2026-03-05T20:00:00.000Z', '2026-03-08T12:00:00.000Z'])(
    'leaves a move from %s to the same or an earlier day to the new day',
    async (previous) => {
      add('moved', '2026-03-05', 70, stale)

      await recalculateStressAfterMove('user-1', new Date(previous), new Date('2026-03-05'))

      expect(db.bulkUpdates).toBe(0)
    }
  )
})

describe('an entered load of 0', () => {
  beforeEach(() => {
    db.workouts.length = 0
    vi.clearAllMocks()
  })

  it('is not replaced by an estimate on a manual workout', async () => {
    add('x', '2026-03-10', 0, { source: 'manual', durationSec: 3600 })

    await calculateWorkoutStress('x', 'user-1')

    expect(normalizeTSS).not.toHaveBeenCalled()
  })

  it('is not replaced on an imported workout once the athlete entered it', async () => {
    add('x', '2026-03-10', 0, { durationSec: 3600, manuallyEditedFields: ['tss', 'trainingLoad'] })

    await calculateWorkoutStress('x', 'user-1')

    expect(normalizeTSS).not.toHaveBeenCalled()
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'

const db = vi.hoisted(() => ({
  records: [] as any[],
  backfilledAt: null as Date | null,
  workout: null as any
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findMany: vi.fn(), findUnique: vi.fn(async () => db.workout) },
    user: {
      findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: db.backfilledAt })),
      update: vi.fn(async ({ data }: any) => {
        db.backfilledAt = data.personalBestsBackfilledAt
        return { updatedAt: new Date() }
      }),
      updateMany: vi.fn(async ({ data }: any) => {
        db.backfilledAt = data.personalBestsBackfilledAt
      })
    },
    workoutStreamV2: {
      upsert: vi.fn(async ({ create }: any) => ({ ...create, workoutId: 'w1' }))
    },
    personalBest: {
      findMany: vi.fn(async ({ where }: any) =>
        db.records.filter((r) => !where.workoutId || r.workoutId === where.workoutId)
      ),
      deleteMany: vi.fn(async ({ where }: any) => {
        db.records = db.records.filter((r) =>
          where.type ? !where.type.in.includes(r.type) : r.workoutId !== where.workoutId
        )
      }),
      // A row as it was read, like Prisma: later writes do not change it
      findUnique: vi.fn(async ({ where }: any) => {
        const found = db.records.find((r) => r.type === where.userId_type.type)
        return found && { ...found }
      }),
      update: vi.fn(async ({ where, data }: any) => {
        Object.assign(
          db.records.find((r) => r.type === where.userId_type.type),
          data
        )
      }),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const record = db.records.find((r) => r.type === where.userId_type.type)
        if (record) Object.assign(record, update)
        else db.records.push({ ...create })
      })
    },
    metricHistory: { create: vi.fn() },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(async () => [{ isDuplicate: false }]),
    $transaction: vi.fn(async (fn: any) =>
      fn((await import('../../../../../server/utils/db')).prisma)
    )
  }
}))

const time = Array.from({ length: 61 }, (_, i) => i)
const save = () =>
  workoutStreamRepository.upsert('w1', { time, watts: time.map(() => 300), distance: [] })

it.each([
  ['hidden behind another copy', [{ isDuplicate: true }], []],
  ['deleted', [], []],
  ['still visible', [{ isDuplicate: false }], ['POWER_5S']]
])('stores a record only for a workout that is %s by then', async (_name, rows, types) => {
  db.records = []
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(rows)
  await pbDetectionService.processCandidate('user-1', 'copy', new Date('2026-03-01'), {
    type: 'POWER_5S',
    category: 'CYCLE',
    value: 500,
    unit: 'W',
    label: 'Peak 5s Power'
  })
  expect(db.records.map(({ type }) => type)).toEqual(types)
})

describe('personal bests on ingestion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.records = []
    db.backfilledAt = new Date()
    db.workout = { userId: 'user-1', type: 'Ride', date: new Date(Date.now() - 86_400_000) }
  })

  it('rebuilds only matching sports and series after a sport correction', async () => {
    db.records = [{ type: 'POWER_5S', category: 'CYCLE', workoutId: 'edited' }]
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { id: 'edited', type: 'TrailRun' },
      { id: 'ride', type: 'VirtualRide' },
      { id: 'other', type: 'Swim' }
    ] as any)
    const read = vi
      .spyOn(workoutStreamRepository, 'findSeriesByWorkoutIds')
      .mockResolvedValue(new Map())
    const detect = vi.spyOn(pbDetectionService, 'detectPBs').mockResolvedValue([])
    try {
      await pbDetectionService.reconcileWorkout('user-1', 'edited')
      expect(db.records).toEqual([])
      expect(read).toHaveBeenCalledWith(['ride'], ['time', 'watts'], {
        numericJson: true,
        throwOnFailure: true
      })
      expect(detect).toHaveBeenCalledWith('edited')
      await pbDetectionService.rebuildPBs('user-1', ['RUN_5K'])
      expect(read).toHaveBeenLastCalledWith(['edited'], ['time', 'distance'], {
        numericJson: true,
        throwOnFailure: true
      })
    } finally {
      read.mockRestore()
      detect.mockRestore()
    }
  })
  it('records the efforts when the streams are saved, once', async () => {
    await save()
    await save()

    expect(db.records.map((r) => r.type)).toEqual(['POWER_5S', 'POWER_30S', 'POWER_1M'])
    expect(db.records[0]).toMatchObject({ value: 300, date: db.workout.date, workoutId: 'w1' })
    expect(prisma.metricHistory.create).toHaveBeenCalledTimes(3)
  })

  it('stores records without a new achievement until the history was looked through', async () => {
    db.backfilledAt = null

    await save()

    expect(db.records).toHaveLength(3)
    expect(prisma.metricHistory.create).not.toHaveBeenCalled()
  })

  it('stores the records of an old workout without a new achievement', async () => {
    db.workout.date = new Date('2024-05-01T08:00:00Z')

    await save()

    expect(db.records).toHaveLength(3)
    expect(prisma.metricHistory.create).not.toHaveBeenCalled()
  })

  it('dates an equal effort from the older workout and leaves a better one alone', async () => {
    db.workout.date = new Date('2024-05-01T08:00:00Z')
    db.records = [
      {
        category: 'CYCLE',
        type: 'POWER_5S',
        value: 300,
        workoutId: 'new',
        date: new Date('2025-01-01')
      },
      {
        category: 'CYCLE',
        type: 'POWER_30S',
        value: 400,
        workoutId: 'new',
        date: new Date('2025-01-01')
      }
    ]

    await save()

    expect(db.records[0]).toMatchObject({ workoutId: 'w1', date: db.workout.date })
    expect(db.records[1]).toMatchObject({ workoutId: 'new', value: 400 })
  })

  it('keeps a better record that another import saved in the meantime', async () => {
    // The lock is granted once the other import is done.
    vi.mocked(prisma.$executeRaw as any).mockImplementationOnce(async () => {
      db.records.push({
        category: 'CYCLE',
        type: 'POWER_5S',
        value: 900,
        workoutId: 'other',
        date: new Date()
      })
    })

    await save()

    expect(db.records[0]).toMatchObject({ workoutId: 'other', value: 900 })
    expect(db.records.map((r) => r.type)).toEqual(['POWER_5S', 'POWER_30S', 'POWER_1M'])
  })

  it('works a record out again that the workout no longer supports', async () => {
    db.records = [
      {
        category: 'CYCLE',
        type: 'POWER_5S',
        value: 900,
        workoutId: 'w1',
        date: new Date('2024-05-01')
      },
      {
        category: 'CYCLE',
        type: 'POWER_30S',
        value: 300,
        workoutId: 'w1',
        date: new Date('2024-05-01')
      }
    ]
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue(true)

    await save()

    expect(rebuild).toHaveBeenCalledExactlyOnceWith('user-1', ['POWER_5S'])
    expect(db.records.map((r) => r.type)).toEqual(['POWER_30S', 'POWER_1M'])
    rebuild.mockRestore()
  })

  it.each([
    ['Ride', ['POWER_5S', 'ELEVATION_GAIN'], 'CYCLE'],
    ['Cycling', ['POWER_5S', 'ELEVATION_GAIN'], 'CYCLE'],
    ['MTB', ['POWER_5S', 'ELEVATION_GAIN'], 'CYCLE'],
    ['MountainBiking', ['POWER_5S', 'ELEVATION_GAIN'], 'CYCLE'],
    ['HorseRide', ['OTHER_POWER_5S', 'OTHER_ELEVATION_GAIN'], 'OTHER'],
    ['Motorcycling', ['OTHER_POWER_5S', 'OTHER_ELEVATION_GAIN'], 'OTHER'],
    ['TrailRun', ['RUN_POWER_5S', 'RUN_ELEVATION_GAIN'], 'RUN'],
    ['Rowing', ['OTHER_POWER_5S', 'OTHER_ELEVATION_GAIN'], 'OTHER']
  ])('keeps power and climbs of a %s apart from other sports', (type, types, category) => {
    const candidates = pbDetectionService.collectCandidates({
      type,
      elevationGain: 500,
      streams: { time: time.slice(0, 11), watts: time.slice(0, 11).map(() => 300) }
    })

    expect(candidates.map((c) => c.type)).toEqual(types)
    expect(candidates.every((c) => c.category === category)).toBe(true)
  })

  it('saves the streams when detection fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(prisma.workout.findUnique).mockRejectedValueOnce(new Error('connection lost'))

    await expect(save()).resolves.toMatchObject({ workoutId: 'w1' })
  })
})

describe('a power series that a new import cleared or left out', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.workout = { userId: 'user-1', type: 'Ride', date: new Date('2024-05-01') }
    db.records = [{ type: 'POWER_1M', value: 300, unit: 'W', workoutId: 'w1' }]
  })

  it.each([
    ['works the record out again once the power is gone', [], []],
    ['keeps the record when the stored power stays', time.map(() => 300), ['POWER_1M']]
  ])('%s', async (_case, watts, remaining) => {
    const read = vi
      .spyOn(workoutStreamRepository, 'findByWorkoutId')
      .mockResolvedValue({ time, watts, heartrate: time.map(() => 140) } as any)
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue(true)
    try {
      await workoutStreamRepository.upsert('w1', {
        time,
        heartrate: time.map(() => 140),
        watts: watts.length ? undefined : null
      })

      expect(db.records.map((r) => r.type)).toEqual(remaining)
      expect(rebuild).toHaveBeenCalledTimes(remaining.length ? 0 : 1)
    } finally {
      read.mockRestore()
      rebuild.mockRestore()
    }
  })
})

it('takes no record from a hidden duplicate', async () => {
  db.records = []
  const streams = { time, watts: time.map(() => 300) }
  const workout = { id: 'w1', userId: 'user-1', type: 'Ride', date: new Date(), streams }

  expect(await pbDetectionService.detectPBs({ ...workout, isDuplicate: true })).toBeNull()
  expect(db.records).toEqual([])
  await pbDetectionService.detectPBs({ ...workout, isDuplicate: false })
  expect(db.records).toHaveLength(3)
})

describe('efforts that replaced streams no longer cover', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.records = [{ type: 'RUN_5K', value: 1500, unit: 's', workoutId: 'w1' }]
  })

  it('works the record out again', async () => {
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue(true)

    await pbDetectionService.rebuildOutdated('user-1', 'w1', [], undefined, {
      time: [0, 1200],
      distance: [0, 4000]
    })

    expect(db.records).toEqual([])
    expect(rebuild).toHaveBeenCalledWith('user-1', ['RUN_5K'])
    rebuild.mockRestore()
  })

  it('drops a former running record after a change to cycling even without distance', async () => {
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue(true)
    try {
      await pbDetectionService.rebuildOutdated(
        'user-1',
        'w1',
        [],
        undefined,
        { time: [0, 1] },
        'VirtualRide'
      )
      expect(db.records).toEqual([])
      expect(rebuild).toHaveBeenCalledWith('user-1', ['RUN_5K'])
    } finally {
      rebuild.mockRestore()
    }
  })
  it('keeps a record when the streams carry no distance at all', async () => {
    await pbDetectionService.rebuildOutdated('user-1', 'w1', [], undefined, {
      time: [0, 1200],
      distance: []
    })

    expect(db.records).toHaveLength(1)
  })
})

describe('a sudden distance after standing still', () => {
  const at = Array.from({ length: 401 }, (_, i) => i)
  const types = (distance: number[]) =>
    pbDetectionService.findFastestDistanceSegments(at, distance).map((c) => c.type)

  it('is no record when the distance goes back', () => {
    expect(types(at.map((t) => (t === 200 ? 500 : 0)))).toEqual([])
    expect(types(at.map((t) => (t >= 200 && t < 240 ? 500 : 0)))).toEqual([])
  })

  it('counts when it arrived late', () => {
    expect(types(at.map((t) => (t >= 200 ? 500 + (t - 200) : 0)))).toEqual(['RUN_400M'])
  })
})

describe('fastest times over a distance', () => {
  const fiveK = (time: number[], distance: number[]) =>
    pbDetectionService.findFastestDistanceSegments(time, distance).find((c) => c.type === 'RUN_5K')
      ?.value
  const seconds = (count: number) => Array.from({ length: count + 1 }, (_, i) => i)

  it('measures the full distance', () => {
    const time = seconds(2100)
    expect(
      fiveK(
        time,
        time.map((t) => t * 2.5)
      )
    ).toBe(2000)
  })

  it('finds the finish between two samples', () => {
    // 5 km after 1,250 of the 1,300 s
    expect(fiveK([0, 1200, 1300], [0, 4800, 5200])).toBe(1250)
    expect(fiveK([0, 100, 1300], [0, 200, 5200])).toBe(1200)
  })

  it('scales a run that GPS recorded slightly short', () => {
    // 4,995 m in 1,998 s, then a minute of standing
    const time = seconds(2058)
    const distance = time.map((t) => Math.min(4995, t * 2.5))
    expect(fiveK(time, distance)).toBe(2000)
    expect(
      fiveK(
        time,
        distance.map((meters) => meters * 0.99)
      )
    ).toBeUndefined()
  })
})

describe('recorded distances that do not follow the runner', () => {
  const time = Array.from({ length: 1501 }, (_, i) => i)
  const best = (distance: number[], type: string) =>
    pbDetectionService.findFastestDistanceSegments(time, distance).find((c) => c.type === type)
      ?.value

  it('measures a treadmill that reports the distance every 100 m', () => {
    // 30 s for each 100 m
    const distance = time.map((t) => Math.floor(t / 30) * 100)
    expect(best(distance, 'RUN_400M')).toBeGreaterThanOrEqual(119)
    expect(best(distance, 'RUN_400M')).toBeLessThanOrEqual(121)
  })

  it('takes no record from a jump of the position', () => {
    const distance = time.map((t) => t * 3 + (t >= 700 ? 500 : 0))
    expect(best(distance, 'RUN_400M')).toBe(133)
    // 4,500 m were run
    expect(best(distance, 'RUN_5K')).toBeUndefined()
  })

  it('spreads the distance that arrives after a tunnel over the time in it', () => {
    const distance = time.map((t) => (t >= 600 && t < 700 ? 1800 : t * 3))
    expect(best(distance, 'RUN_1K')).toBe(333)
  })

  it('takes no distance from a step back after the position had recovered', () => {
    // 390 m were run
    const [short] = pbDetectionService.findFastestDistanceSegments(
      [0, 1, 2, 52, 53, 103],
      [0, 1000, 0, 200, 190, 390]
    )
    expect(short).toBeUndefined()
  })

  it('takes no distance from steps back after a jump that stays', () => {
    const run = time.map((t) => t * 3 + (t >= 100 ? 500 : 0))
    const noisy = run.map((meters, t) => (t > 200 && t % 10 === 0 ? meters - 8 : meters))
    expect(best(run, 'RUN_1K')).toBe(333)
    expect(best(noisy, 'RUN_1K')).toBeGreaterThanOrEqual(331)
  })

  it('reads on after a wrong value that goes back in two steps', () => {
    const distance = time.map((t) => (t === 100 ? 90_000 : t === 101 ? 30_000 : t * 4))
    expect(best(distance, 'RUN_5K')).toBe(1250)
  })

  it('reads on after a small jump within a larger one', () => {
    const distance = time.map(
      (t) => t * 4 + (t >= 100 && t < 110 ? 90_000 : 0) + (t === 105 ? 20 : 0)
    )
    expect(best(distance, 'RUN_5K')).toBe(1250)
  })

  it('goes back after small jumps, during which the runner ran on', () => {
    const jumping = (off: number) => time.map((t) => t * 4 + (t % 60 === 30 ? off : 0))
    expect(best(jumping(9), 'RUN_5K')).toBe(best(jumping(60), 'RUN_5K'))
  })

  it('takes no distance from steps back and forth after a wrong value', () => {
    // 4 m were run
    const distance = [0, 100, 0, ...Array.from({ length: 200 }, (_, i) => (i % 2 ? 0 : 4))]
    const seconds = distance.map((_, i) => i)
    expect(pbDetectionService.findFastestDistanceSegments(seconds, distance)).toEqual([])
    expect(pbDetectionService.recordedDistance(seconds, distance)).toBeLessThan(20)
  })

  it('reads on after a single wrong value', () => {
    const distance = time.map((t) => (t === 100 ? 90_000 : t * 4))
    expect(best(distance, 'RUN_5K')).toBe(1250)
    expect(best(distance, 'RUN_400M')).toBe(100)
  })
})

describe('records that an earlier version measured over a shorter distance', () => {
  const time = Array.from({ length: 2101 }, (_, i) => i)
  const running = (secondsFor5K: number) => ({
    time,
    distance: time.map((t) => (t * 5000) / secondsFor5K)
  })
  const candidateFor = (streams: any) =>
    pbDetectionService.collectCandidates({ type: 'Run', streams }).find((c) => c.type === 'RUN_5K')!
  const old = running(2000)

  beforeEach(() => {
    vi.clearAllMocks()
    // 1,996 s is the time over 4,990 m
    db.records = [
      { type: 'RUN_5K', value: 1996, unit: 's', workoutId: 'old', date: new Date('2026-01-01') }
    ]
  })

  it('gives way to a run that is faster over the full distance', async () => {
    const find = vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValue(old as any)
    const process = (seconds: number) =>
      pbDetectionService.processCandidate(
        'user-1',
        'new',
        new Date(),
        candidateFor(running(seconds))
      )

    expect(await process(2001)).toBe(false)
    expect(db.records[0]).toMatchObject({ value: 2000, workoutId: 'old' })
    expect(prisma.metricHistory.create).not.toHaveBeenCalled()

    expect(await process(1998)).toBe(true)
    expect(db.records[0]).toMatchObject({ value: 1998, workoutId: 'new' })
    expect(vi.mocked(prisma.metricHistory.create).mock.calls[0]![0].data).toMatchObject({
      oldValue: 2000
    })
    find.mockRestore()
  })

  it('gives way to a run whose time equals the one over the shorter distance', async () => {
    const find = vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValue(old as any)
    db.workout = { userId: 'user-1', type: 'Run', date: new Date() }
    db.backfilledAt = new Date()

    await pbDetectionService.detectFromSavedStreams('new', running(1996))

    expect(db.records.find((r) => r.type === 'RUN_5K')).toMatchObject({
      value: 1996,
      workoutId: 'new'
    })
    find.mockRestore()
  })

  it('stays with a sparsely recorded run that was faster than it says', async () => {
    const at = time.filter((t) => t % 8 === 0)
    const find = vi
      .spyOn(workoutStreamRepository, 'findByWorkoutId')
      .mockResolvedValue({ time: at, distance: at.map((t) => t * 3.5) } as any)
    // Really 1,429 s
    db.records[0].value = 1432
    const process = (seconds: number) =>
      pbDetectionService.processCandidate(
        'user-1',
        'new',
        new Date(),
        candidateFor(running(seconds))
      )

    expect(await process(1430)).toBe(false)
    expect(db.records[0]).toMatchObject({ value: 1429, workoutId: 'old' })
    expect(prisma.metricHistory.create).not.toHaveBeenCalled()
    expect(await process(1428)).toBe(true)
    expect(db.records[0]).toMatchObject({ value: 1428, workoutId: 'new' })
    find.mockRestore()
  })

  it('gives way when the faster run is imported', async () => {
    const find = vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValue(old as any)
    db.workout = { userId: 'user-1', type: 'Run', date: new Date() }
    db.backfilledAt = new Date()

    await pbDetectionService.detectFromSavedStreams('new', running(1998))

    expect(db.records.find((r) => r.type === 'RUN_5K')).toMatchObject({
      value: 1998,
      workoutId: 'new'
    })
    find.mockRestore()
  })

  it('is not beaten by the same recording', async () => {
    // Read every 8 s, the old way counted up to 8 s too much
    const at = time.filter((t) => t % 8 === 0)
    const streams = { time: at, distance: at.map((t) => t * 3.5) }
    const find = vi
      .spyOn(workoutStreamRepository, 'findByWorkoutId')
      .mockResolvedValue(streams as any)
    const candidate = candidateFor(streams)
    expect(candidate.value).toBe(1429)
    db.records[0].value = 1432

    expect(await pbDetectionService.processCandidate('user-1', 'old', new Date(), candidate)).toBe(
      false
    )
    expect(db.records[0].value).toBe(1429)
    expect(prisma.metricHistory.create).not.toHaveBeenCalled()
    find.mockRestore()
  })

  it('is worked out again when it came from a jump of the position', async () => {
    const at = time.slice(0, 1501)
    const streams = { time: at, distance: at.map((t) => t * 3 + (t >= 700 ? 500 : 0)) }
    db.records = [{ type: 'RUN_400M', value: 1, unit: 's', workoutId: 'old' }]
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue(true)
    const candidates = pbDetectionService.collectCandidates({ type: 'Run', streams })

    await pbDetectionService.rebuildOutdated('user-1', 'old', candidates, undefined, streams)

    expect(rebuild).toHaveBeenCalledWith('user-1', ['RUN_400M'])
    rebuild.mockRestore()
  })
})

describe('batched backfillUserPBs parity with sequential detectPBs', () => {
  const createInMemoryPrisma = (workouts: any[], initialRecords: any[] = []) => {
    const state = {
      records: initialRecords.map((r) => ({ ...r })),
      backfilledAt: null as Date | null,
      updatedAt: new Date('2026-03-01')
    }
    const client: any = {
      workout: {
        findMany: vi.fn(async () => workouts)
      },
      user: {
        findUnique: vi.fn(async () => ({
          personalBestsBackfilledAt: state.backfilledAt,
          updatedAt: state.updatedAt
        })),
        updateMany: vi.fn(async ({ where, data }: any) => {
          if (where.updatedAt.getTime() !== state.updatedAt.getTime()) return
          state.backfilledAt = data.personalBestsBackfilledAt
        })
      },
      personalBest: {
        findMany: vi.fn(async ({ where }: any) =>
          state.records.filter((r) => {
            if (where?.userId && r.userId !== where.userId) return false
            if (where?.workoutId && r.workoutId !== where.workoutId) return false
            if (where?.type?.in && !where.type.in.includes(r.type)) return false
            return true
          })
        ),
        findUnique: vi.fn(
          async ({ where }: any) =>
            state.records.find(
              (r) => r.userId === where.userId_type.userId && r.type === where.userId_type.type
            ) ?? null
        ),
        deleteMany: vi.fn(async ({ where }: any) => {
          state.records = state.records.filter((r) => {
            const matchUser = !where?.userId || r.userId === where.userId
            const matchWorkout = !where?.workoutId || r.workoutId === where.workoutId
            const matchType = !where?.type?.in || where.type.in.includes(r.type)
            return !(matchUser && matchWorkout && matchType)
          })
        }),
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const existing = state.records.find(
            (r) => r.userId === where.userId_type.userId && r.type === where.userId_type.type
          )
          if (existing) Object.assign(existing, update)
          else state.records.push({ ...create })
        })
      },
      metricHistory: { create: vi.fn() },
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn(async () => [{ isDuplicate: false }]),
      $transaction: vi.fn(async (fn: any) => fn(client))
    }
    return { client, state }
  }

  it('quietly restores the winning run when a recent backfill corrects an understated time', async () => {
    const date = new Date(Date.now() - 86400000)
    const workouts = ['old', 'winner'].map((id) => ({ id, date, userId: 'user-1', type: 'Run' }))
    const streams = new Map<string, any>([
      ['old', { time: [0, 998, 1000], distance: [0, 4990, 5000] }],
      ['winner', { time: [0, 999], distance: [0, 5000] }]
    ])
    const { state, client } = createInMemoryPrisma(workouts, [
      { userId: 'user-1', type: 'RUN_5K', category: 'RUN', workoutId: 'old', date, value: 998 }
    ])
    const read = vi
      .spyOn(workoutStreamRepository, 'findSeriesByWorkoutIds')
      .mockResolvedValue(streams)
    try {
      await pbDetectionService.backfillUserPBs('user-1', client)
      expect(client.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'user-1', updatedAt: state.updatedAt },
        data: {
          personalBestsBackfilledAt: expect.any(Date),
          runningRecordsV1At: state.backfilledAt
        }
      })
      expect(state.records.find((r) => r.type === 'RUN_5K')).toMatchObject({
        workoutId: 'winner',
        value: 999
      })
      expect(client.metricHistory.create).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ type: 'PB_RUN_5K' }) })
      )
      expect(client.metricHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ type: 'PB_RUN_400M' }) })
      )
    } finally {
      read.mockRestore()
    }
  })

  it.each([
    ['became a run', { isDuplicate: false, type: 'Run' }],
    ['was hidden', { isDuplicate: true, type: 'Ride' }]
  ])('takes the next best ride when the best one %s meanwhile', async (_case, row) => {
    const date = new Date('2024-05-01')
    const workouts = ['edited', 'ride'].map((id) => ({ id, date, userId: 'user-1', type: 'Ride' }))
    const watts = (value: number) => ({ time, watts: time.map(() => value) })
    const { state, client } = createInMemoryPrisma(workouts)
    client.$queryRaw = vi.fn(async (_sql: any, id: string) => [
      id === 'edited' ? row : { isDuplicate: false, type: 'Ride' }
    ])
    const read = vi.spyOn(workoutStreamRepository, 'findSeriesByWorkoutIds').mockResolvedValue(
      new Map<string, any>([
        ['edited', watts(350)],
        ['ride', watts(320)]
      ])
    )
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValueOnce(false)
    try {
      await pbDetectionService.backfillUserPBs('user-1', client)
      expect(state.records).toEqual([])
      expect(rebuild).toHaveBeenCalledWith('user-1', ['POWER_5S', 'POWER_30S', 'POWER_1M'])
      // Still due, because the rebuild failed
      expect(state.backfilledAt).toBeNull()
    } finally {
      read.mockRestore()
      rebuild.mockRestore()
    }
  })

  it('produces identical PersonalBest records to sequential detectPBs across rides, runs, ties, and improvements', async () => {
    const rideTime = Array.from({ length: 65 }, (_, i) => i)
    const fixtures = [
      {
        id: 'ride-1',
        userId: 'user-1',
        type: 'Ride',
        date: new Date('2024-01-10T08:00:00Z'),
        elevationGain: 450,
        averageHr: 150,
        averageCadence: 88,
        maxHr: 175,
        maxCadence: 105,
        streams: { time: rideTime, watts: rideTime.map(() => 310), distance: null }
      },
      {
        id: 'ride-2-tie',
        userId: 'user-1',
        type: 'Ride',
        date: new Date('2024-03-15T08:00:00Z'),
        elevationGain: 900,
        averageHr: 155,
        averageCadence: 90,
        maxHr: 180,
        maxCadence: 110,
        streams: { time: rideTime, watts: rideTime.map(() => 310), distance: null }
      },
      {
        id: 'ride-3-peak',
        userId: 'user-1',
        type: 'Ride',
        date: new Date('2024-05-20T08:00:00Z'),
        elevationGain: 600,
        averageHr: 162,
        averageCadence: 92,
        maxHr: 188,
        maxCadence: 115,
        streams: {
          time: rideTime,
          watts: rideTime.map((s) => (s < 10 ? 520 : 280)),
          distance: null
        }
      },
      {
        id: 'run-1',
        userId: 'user-1',
        type: 'Run',
        date: new Date('2024-02-01T08:00:00Z'),
        elevationGain: 120,
        averageHr: 165,
        averageCadence: 176,
        maxHr: 185,
        maxCadence: 190,
        streams: { time: [0, 600, 1250], watts: null, distance: [0, 2500, 5000] }
      },
      {
        id: 'run-2-faster',
        userId: 'user-1',
        type: 'Run',
        date: new Date('2024-06-01T08:00:00Z'),
        elevationGain: 80,
        averageHr: 170,
        averageCadence: 182,
        maxHr: 192,
        maxCadence: 195,
        streams: { time: [0, 560, 1180], watts: null, distance: [0, 2500, 5000] }
      }
    ]

    const streamMap = new Map(fixtures.map((w) => [w.id, w.streams]))
    const findSeriesSpy = vi
      .spyOn(workoutStreamRepository, 'findSeriesByWorkoutIds')
      .mockImplementation(async (ids) => {
        const res = new Map<string, any>()
        for (const id of ids) {
          if (streamMap.has(id)) res.set(id, streamMap.get(id))
        }
        return res
      })
    const findSpy = vi
      .spyOn(workoutStreamRepository, 'findByWorkoutId')
      .mockImplementation(async (id) => streamMap.get(id) as any)

    try {
      const sequential = createInMemoryPrisma(fixtures)
      for (const workout of fixtures) {
        await pbDetectionService.detectPBs(workout, sequential.client)
      }

      const batched = createInMemoryPrisma(fixtures.map(({ streams: _s, ...w }) => w))
      const processed = await pbDetectionService.backfillUserPBs('user-1', batched.client)

      const normalize = (rows: any[]) =>
        [...rows]
          .sort((a, b) => a.type.localeCompare(b.type))
          .map(({ type, category, value, unit, workoutId, date, metadata }) => ({
            type,
            category,
            value,
            unit,
            workoutId,
            date: date.toISOString(),
            metadata
          }))

      expect(processed).toBe(fixtures.length)
      expect(batched.state.backfilledAt).toBeInstanceOf(Date)
      expect(normalize(batched.state.records)).toEqual(normalize(sequential.state.records))
      expect(normalize(batched.state.records).length).toBeGreaterThan(0)
    } finally {
      findSeriesSpy.mockRestore()
      findSpy.mockRestore()
    }
  })
})

describe('full-distance running records', () => {
  const best = (times: number[], distances: number[]) =>
    pbDetectionService
      .findFastestDistanceSegments(times, distances)
      .find((c) => c.type === 'RUN_5K')?.value

  it('stores whole seconds', () => {
    const seconds = Array.from({ length: 1301 }, (_, i) => i)
    expect(
      best(
        seconds,
        seconds.map((s) => s * 4.007)
      )
    ).toBe(1248)
  })

  it('uses the entire 5 km even if the last 10 m are slower', () => {
    const seconds = Array.from({ length: 1001 }, (_, i) => i)
    expect(
      best(
        seconds,
        seconds.map((t) => t * 5)
      )
    ).toBe(1000)
    expect(best([0, 998, 1010], [0, 4990, 5000])).toBe(1010)
  })

  it('scales only a short recording inside the tolerance, relative to its first sample', () => {
    expect(best([30, 1028], [50, 5040])).toBe(1000)
    expect(best([30, 1028], [50, 5039])).toBeUndefined()
  })

  it('interpolates either boundary and keeps pauses inside the effort', () => {
    expect(best([0, 900, 1100], [0, 4900, 5100])).toBe(1000)
    expect(best([0, 200, 1100], [0, 200, 5100])).toBe(1000)
    expect(best([0, 10, 510, 540, 1040, 1050], [0, 0, 2500, 2500, 5000, 5000])).toBe(1030)
  })

  it.each([998, 1002])(
    'corrects a stored %i s run without announcing another achievement',
    async (value) => {
      vi.clearAllMocks()
      const date = new Date(Date.now() - 86400000)
      const workout = {
        id: 'w1',
        userId: 'user-1',
        type: 'Run',
        date,
        streams: { time: [0, 998, 1000], distance: [0, 4990, 5000] }
      }
      db.records = pbDetectionService
        .collectCandidates(workout)
        .map((c) => ({ ...c, workoutId: 'w1', date, value: c.type === 'RUN_5K' ? value : c.value }))
      if (value < 1000) vi.mocked(prisma.workout.findMany).mockResolvedValueOnce([workout] as any)
      const read = vi
        .spyOn(workoutStreamRepository, 'findSeriesByWorkoutIds')
        .mockResolvedValue(new Map([['w1', workout.streams as any]]))
      const readOne = vi
        .spyOn(workoutStreamRepository, 'findByWorkoutId')
        .mockResolvedValue(workout.streams as any)
      try {
        expect(await pbDetectionService.detectPBs(workout)).toEqual([])
        expect(db.records.find((r) => r.type === 'RUN_5K')).toMatchObject({
          workoutId: 'w1',
          value: 1000,
          date
        })
        expect(prisma.metricHistory.create).not.toHaveBeenCalled()
      } finally {
        read.mockRestore()
        readOne.mockRestore()
      }
    }
  )

  it('does not return historical improvements as new achievements', async () => {
    vi.clearAllMocks()
    db.records = []
    const workout = {
      id: 'older',
      userId: 'user-1',
      type: 'Run',
      date: new Date('2024-01-01'),
      streams: { time: [0, 1000], distance: [0, 5000] }
    }
    expect(await pbDetectionService.detectPBs(workout)).toEqual([])
    expect(db.records.find((r) => r.type === 'RUN_5K')?.value).toBe(1000)
    expect(prisma.metricHistory.create).not.toHaveBeenCalled()
  })
})

describe('recordings that the database could not return', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'ride', type: 'Ride' }] as any)
    db.records = []
    db.backfilledAt = new Date('2026-01-01')
  })

  it('leave a rebuild due', async () => {
    vi.mocked(prisma.$queryRaw).mockRejectedValueOnce(new Error('timeout'))
    expect(await pbDetectionService.rebuildPBs('user-1', ['POWER_5S'])).toBe(false)
    expect(db.backfilledAt).toBeNull()
  })

  it('stop a backfill, so that the job repeats it', async () => {
    vi.mocked(prisma.$queryRaw).mockRejectedValueOnce(new Error('timeout'))
    db.backfilledAt = null
    await expect(pbDetectionService.backfillUserPBs('user-1')).rejects.toThrow('timeout')
    expect(db.backfilledAt).toBeNull()
  })

  it('stop the check of a single workout', async () => {
    vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockRejectedValueOnce(new Error('timeout'))
    db.workout = { id: 'ride', userId: 'user-1', type: 'Ride' }
    await expect(pbDetectionService.detectPBs('ride')).rejects.toThrow('timeout')
  })
})

describe('records moved by a merge', () => {
  const record = (type: string, workoutId = 'w1') => ({ type, workoutId, value: 320 })

  beforeEach(() => {
    vi.clearAllMocks()
    db.workout = { type: 'Ride', elevationGain: null }
    db.records = [record('POWER_5S'), record('ELEVATION_GAIN'), record('POWER_1M', 'other')]
  })

  it('works out again what the visible workout cannot show', async () => {
    vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValueOnce(null as any)
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValueOnce(true)

    await pbDetectionService.rebuildUnsupported('user-1', 'w1')

    expect(rebuild).toHaveBeenCalledWith('user-1', ['POWER_5S', 'ELEVATION_GAIN'])
    expect(db.records.map((r) => r.type)).toEqual(['POWER_1M'])
    rebuild.mockRestore()
  })

  it.each([
    [500, true],
    [2000, false]
  ])('with %i m of climbing, gives up a record of 2,000 m: %s', async (elevationGain, removed) => {
    db.workout = { type: 'Ride', elevationGain }
    db.records = [{ type: 'ELEVATION_GAIN', workoutId: 'w1', value: 2000 }]
    vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValueOnce(null as any)

    const { types } = await pbDetectionService.removeUnsupported('user-1', 'w1')
    expect(types).toEqual(removed ? ['ELEVATION_GAIN'] : [])
    expect(db.records).toHaveLength(removed ? 0 : 1)
  })

  const cleared = { backfilledAt: new Date('2026-01-01'), clearedAt: new Date('2026-02-01') }

  it('gives up a power record that its own recording never reached', async () => {
    db.records = [record('POWER_5S')]
    vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValueOnce({
      time,
      watts: time.map(() => 200)
    } as any)
    const { types } = await pbDetectionService.removeUnsupported('user-1', 'w1', cleared)
    expect(types).toEqual(['POWER_5S'])
    expect(db.records).toEqual([])
    expect(db.backfilledAt).toBeNull()
  })

  it.each([
    ['puts the marker back when all records stay', false],
    ['leaves the check due when the recording cannot be read', true]
  ])('%s', async (_case, fails) => {
    db.backfilledAt = null
    db.records = [record('POWER_5S')]
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = vi.spyOn(workoutStreamRepository, 'findByWorkoutId')
    if (fails) read.mockRejectedValueOnce(new Error('timeout'))
    else read.mockResolvedValueOnce({ time, watts: time.map(() => 320) } as any)

    const { types } = await pbDetectionService.removeUnsupported('user-1', 'w1', cleared)
    expect(types).toEqual([])
    expect(db.records).toHaveLength(1)
    expect(db.backfilledAt).toEqual(fails ? null : cleared.backfilledAt)
  })

  it('keeps the records that its own data can hold', async () => {
    db.workout = { type: 'Ride', elevationGain: 500 }
    vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValueOnce({
      time,
      watts: time.map(() => 320)
    } as any)
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs')

    await pbDetectionService.rebuildUnsupported('user-1', 'w1')

    expect(rebuild).not.toHaveBeenCalled()
    expect(db.records).toHaveLength(3)
    rebuild.mockRestore()
  })
})

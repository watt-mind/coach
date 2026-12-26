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
    user: { findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: db.backfilledAt })) },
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
      findUnique: vi.fn(async ({ where }: any) =>
        db.records.find((r) => r.type === where.userId_type.type)
      ),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const record = db.records.find((r) => r.type === where.userId_type.type)
        if (record) Object.assign(record, update)
        else db.records.push({ ...create })
      })
    },
    metricHistory: { create: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (fn: any) =>
      fn((await import('../../../../../server/utils/db')).prisma)
    )
  }
}))

const time = Array.from({ length: 61 }, (_, i) => i)
const save = () =>
  workoutStreamRepository.upsert('w1', { time, watts: time.map(() => 300), distance: [] })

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
      expect(read).toHaveBeenCalledWith(['ride'], ['time', 'watts'], { numericJson: true })
      expect(detect).toHaveBeenCalledWith('edited')
      await pbDetectionService.rebuildPBs('user-1', ['RUN_5K'])
      expect(read).toHaveBeenLastCalledWith(['edited'], ['time', 'distance'], { numericJson: true })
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

describe('batched backfillUserPBs parity with sequential detectPBs', () => {
  const createInMemoryPrisma = (workouts: any[], initialRecords: any[] = []) => {
    const state = {
      records: initialRecords.map((r) => ({ ...r })),
      backfilledAt: null as Date | null
    }
    const client: any = {
      workout: {
        findMany: vi.fn(async () => workouts)
      },
      user: {
        findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: state.backfilledAt })),
        update: vi.fn(async ({ data }: any) => {
          if ('personalBestsBackfilledAt' in data) {
            state.backfilledAt = data.personalBestsBackfilledAt
          }
          return { id: 'user-1', personalBestsBackfilledAt: state.backfilledAt }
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
      expect(client.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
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

describe('records moved by a merge', () => {
  const record = (type: string, workoutId = 'w1') => ({ type, workoutId, value: 320 })

  beforeEach(() => {
    vi.clearAllMocks()
    db.workout = { elevationGain: null }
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

  it('keeps the records that its own data can hold', async () => {
    db.workout = { elevationGain: 500 }
    vi.spyOn(workoutStreamRepository, 'findByWorkoutId').mockResolvedValueOnce({
      time,
      watts: time.map(() => 200)
    } as any)
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs')

    await pbDetectionService.rebuildUnsupported('user-1', 'w1')

    expect(rebuild).not.toHaveBeenCalled()
    expect(db.records).toHaveLength(3)
    rebuild.mockRestore()
  })
})

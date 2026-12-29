import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '../../../server/utils/db'
import { createUserNotification } from '../../../server/utils/notifications'
import { parseFitFile } from '../../../server/utils/fit'
import { triggerWorkoutDeduplicationIfEnabled } from '../../../server/utils/trigger-workout-deduplication'
import { linkWorkoutToMatchingPlannedWorkout } from '../../../server/utils/planned-workout-linking'
import { calculateWorkoutStress } from '../../../server/utils/calculate-workout-stress'
import { workoutStreamRepository } from '../../../server/utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../server/utils/repositories/sportSettingsRepository'
import { ingestFitFile } from '../../../trigger/ingest-fit-file'

vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(async (_userId: string, type: string) => ({
      types: [type],
      powerZones: (await import('../../../server/utils/training-metrics')).DEFAULT_POWER_ZONES
    }))
  }
}))

const matches = vi.hoisted(
  () =>
    (file: any, { createdAt, ...where }: any) =>
      Object.entries(where).every(([key, value]) => file[key] === value) &&
      (!createdAt || (file.createdAt ?? 0) <= (createdAt.lte ?? 0))
)
const db = vi.hoisted(() => ({
  files: [] as any[],
  workouts: [] as any[],
  streams: new Map<string, any>(),
  locks: new Map<string, Promise<void>>()
}))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(
        async ({ where }: any) => db.workouts.find((workout) => workout.id === where.id) ?? null
      )
    },
    fitFile: {
      findUnique: vi.fn(
        async ({ where }: any) => db.files.find((file) => matches(file, where)) ?? null
      ),
      update: vi.fn(async ({ where, data }: any) =>
        Object.assign(
          db.files.find((file) => file.id === where.id),
          data
        )
      ),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const files = db.files.filter((file) => matches(file, where))
        files.forEach((file) => Object.assign(file, data))
        return { count: files.length }
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        db.files = db.files.filter((file) => !matches(file, where))
      })
    }
  }
}))
vi.mock('../../../server/utils/shared-lock', () => ({
  waitForSharedLock: vi.fn(async (key: string) => {
    const before = db.locks.get(key) ?? Promise.resolve()
    let release = () => {}
    db.locks.set(
      key,
      before.then(() => new Promise<void>((resolve) => (release = resolve)))
    )
    await before
    return async () => release()
  })
}))
vi.mock('../../../server/utils/fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/fit')>()),
  parseFitFile: vi.fn()
}))
vi.mock('../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: vi.fn(),
  deduplicateAfterSync: vi.fn()
}))
vi.mock('../../../server/utils/planned-workout-linking', () => ({
  linkWorkoutToMatchingPlannedWorkout: vi.fn()
}))
vi.mock('../../../server/utils/wahoo-identity', () => ({
  restoreWahooIdentity: vi.fn(),
  buildWahooSummaryUpdate: vi.fn(async (_userId, summary) => summary)
}))
vi.mock('../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: vi.fn(async (_userId, source, externalId, createData, updateData) => {
      const existing = db.workouts.find(
        (row) => row.source === source && row.externalId === externalId
      )
      if (existing) return { record: Object.assign(existing, updateData), isNew: false }
      const record = { id: `workout-${db.workouts.length + 1}`, ...createData }
      db.workouts.push(record)
      return { record, isNew: true }
    }),
    getByExternalId: vi.fn(
      async (_userId, source, externalId) =>
        db.workouts.find((row) => row.source === source && row.externalId === externalId) ?? null
    ),
    markAnalysisOutdated: vi.fn()
  }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    upsert: vi.fn(async (workoutId, data) => db.streams.set(workoutId, data)),
    findByWorkoutIdOrThrow: vi.fn(async (workoutId) => db.streams.get(workoutId) ?? null),
    findExtrasMetaByWorkoutIds: vi.fn(async () => new Map())
  }
}))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(async () => ({ ctl: 0, atl: 0 }))
}))

const start = Date.parse('2026-06-01T06:00:00.000Z')
const at = (second: number) => new Date(start + second * 1000)

function fit(sessions: any[], records: any[]) {
  return {
    protocolVersion: 32,
    profileVersion: 2100,
    sessions,
    laps: [],
    records,
    events: [],
    device_infos: []
  } as any
}

const run = (payload: Record<string, unknown> = {}) =>
  (ingestFitFile as any).run({ userId: 'user-1', fitFileId: 'file-1', ...payload })

beforeEach(() => {
  vi.clearAllMocks()
  db.files = [{ id: 'file-1', filename: 'race.fit', fileData: Buffer.from('x'), workoutId: null }]
  db.workouts = []
  db.streams.clear()
  db.locks.clear()
})

describe('after a FIT import', () => {
  it('matches each saved session with its plan', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(
      fit(
        [
          { start_time: at(0), sport: 'cycling', total_elapsed_time: 100 },
          { start_time: at(200), sport: 'running', total_elapsed_time: 100 }
        ],
        []
      )
    )

    await run()

    expect(
      vi.mocked(linkWorkoutToMatchingPlannedWorkout).mock.calls.map(([workout]) => workout.type)
    ).toEqual(['Run', 'Ride'])
  })

  it('starts workout deduplication', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([{ start_time: at(0), sport: 'running' }], []))

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledWith('user-1')
  })
})

describe('a FIT session without calories or ascent', () => {
  const update = async (session: Record<string, unknown>) => {
    vi.mocked(parseFitFile).mockResolvedValue(
      fit([{ start_time: at(0), sport: 'cycling', ...session }], [])
    )
    db.workouts = [
      { id: 'summary', source: 'wahoo', externalId: '123', calories: 640, elevationGain: 210 }
    ]
    await run({ source: 'wahoo', externalId: '123', rawJson: { id: 123, workout_type_id: 0 } })
    return db.workouts[0]
  }

  it('keeps what the Wahoo summary reported', async () => {
    await expect(update({})).resolves.toMatchObject({ calories: 640, elevationGain: 210 })
  })

  it('keeps it when the file has no session at all', async () => {
    const record = { timestamp: at(0), heart_rate: 120, distance: 0 }
    vi.mocked(parseFitFile).mockResolvedValue(fit([], [record, { ...record, timestamp: at(60) }]))
    db.workouts = [
      { id: 'summary', source: 'wahoo', externalId: '123', calories: 640, elevationGain: 210 }
    ]
    await run({ source: 'wahoo', externalId: '123', rawJson: { id: 123, workout_type_id: 0 } })

    expect(db.workouts[0]).toMatchObject({ durationSec: 60, calories: 640, elevationGain: 210 })
  })

  it('stores a stated zero', async () => {
    await expect(update({ total_calories: 0, total_ascent: 0 })).resolves.toMatchObject({
      calories: 0,
      elevationGain: 0
    })
  })
})

describe('another file for a stored workout', () => {
  const ingest = async (externalId: string) => {
    db.files = [
      { id: 'old', filename: 'a.fit', fileData: Buffer.from('a'), workoutId: 'workout-1' },
      { id: 'file-1', filename: 'a.fit', fileData: Buffer.from('b'), workoutId: null }
    ]
    db.workouts = [{ id: 'workout-1', source: 'fit_file', externalId, tss: 40 }]
    vi.mocked(parseFitFile).mockResolvedValue(
      fit([{ start_time: at(0), sport: 'running', total_distance: 5000 }], [])
    )
    return run({ externalId })
  }

  it('takes the place of the old one', async () => {
    await expect(ingest('health_1')).resolves.toMatchObject({
      success: true,
      workoutId: 'workout-1'
    })

    expect(db.files).toMatchObject([{ id: 'file-1', workoutId: 'workout-1' }])
    expect(db.workouts).toMatchObject([{ id: 'workout-1', distanceMeters: 5000, tss: null }])
  })

  it('is linked to the data that it brought, without the load of the old one', async () => {
    await ingest('other_1')
    expect(db.files).toMatchObject([{ id: 'file-1', workoutId: 'workout-1' }])
    expect(db.workouts).toMatchObject([{ distanceMeters: 5000, tss: null }])
    // It can't stay without one, so the run is tried again when this fails.
    expect(calculateWorkoutStress).toHaveBeenCalledWith('workout-1', 'user-1', {
      requireLoad: true
    })
  })

  it('leaves nothing of the replaced recording', async () => {
    const recordsWith = (values: object) =>
      Array.from({ length: 60 }, (_, i) => ({
        timestamp: at(i),
        elapsed_time: i,
        ...values
      }))
    const session = { start_time: at(0), sport: 'cycling', total_timer_time: 60 }
    vi.mocked(parseFitFile).mockResolvedValueOnce(
      fit(
        [
          { ...session, avg_power: 215, max_power: 900, normalized_power: 240, avg_heart_rate: 150 }
        ],
        recordsWith({ power: 215, heart_rate: 150 })
      )
    )
    await run()
    Object.assign(db.workouts[0], { trainingLoad: 40, hrLoad: 38, intensity: 0.9 })
    Object.assign(db.streams.get('workout-1'), { powerZoneTimes: [60] })

    db.files.push({
      id: 'file-2',
      filename: 'race.fit',
      fileData: Buffer.from('y'),
      workoutId: null,
      createdAt: at(100)
    })
    vi.mocked(parseFitFile).mockResolvedValueOnce(fit([session], recordsWith({ power: 200 })))
    await run({ fitFileId: 'file-2' })

    expect(db.workouts).toHaveLength(1)
    expect(db.workouts[0]).toMatchObject({
      averageWatts: 200,
      maxWatts: 200,
      normalizedPower: 200,
      kilojoules: 12,
      averageHr: null,
      maxHr: null,
      trainingLoad: null,
      hrLoad: null,
      intensity: null
    })
    // Counted again from the new file
    expect(db.streams.get('workout-1').powerZoneTimes).toEqual([0, 0, 60, 0, 0])
  })
})

describe('a file with the start and the name of a stored one', () => {
  const recording = (sport: string, seconds: number, heartRate: number, values: object = {}) =>
    fit(
      [{ start_time: at(0), sport, total_timer_time: seconds, total_distance: seconds * 5 }],
      Array.from({ length: seconds }, (_, i) => ({
        timestamp: at(i),
        elapsed_time: i,
        heart_rate: heartRate + (i % 20),
        distance: i * 5,
        ...values
      }))
    )
  const ride = recording('cycling', 300, 130)
  const importAs = (id: string, filename: string, file: any) => {
    db.files.push({ id, filename, fileData: Buffer.from(id), workoutId: null })
    vi.mocked(parseFitFile).mockResolvedValueOnce(file)
    return run({ fitFileId: id })
  }
  const run_ = recording('running', 200, 160, { distance: undefined })

  beforeEach(async () => {
    db.files = []
    await importAs('first', 'race-1.fit', ride)
  })

  it.each([
    ['another sport', run_],
    ['another sport of the same length', recording('running', 300, 160, { distance: undefined })],
    ['another ride', recording('cycling', 200, 160, { distance: undefined })]
  ])('is a workout of its own when it holds %s', async (_name, other) => {
    const stored = structuredClone(db.workouts[0])
    await importAs('second', 'race_1.fit', other)

    expect(db.workouts).toHaveLength(2)
    expect(db.workouts[0]).toEqual(stored)
    expect(db.files.map((file) => file.workoutId)).toEqual(['workout-1', 'workout-2'])
    expect(db.streams.get('workout-1').heartrate).toHaveLength(300)
  })

  it('updates that one when it comes again', async () => {
    await importAs('second', 'race_1.fit', run_)
    await importAs('third', 'race_1.fit', {
      ...run_,
      sessions: [{ ...run_.sessions[0], total_calories: 99 }]
    })

    expect(db.workouts).toMatchObject([{ type: 'Ride', calories: 0 }, { calories: 99 }])
    expect(db.files.map((file) => file.id)).toEqual(['first', 'third'])
  })

  it.each([
    ['a longer version', recording('cycling', 600, 130)],
    ['another sport for the same samples', recording('running', 300, 130)],
    ['corrected samples', recording('cycling', 300, 160, { distance: undefined })],
    ['a summary only', fit([{ ...ride.sessions[0], total_calories: 99 }], [])]
  ])('updates the stored one when it is %s of the recording', async (_name, version) => {
    await importAs('second', 'race-1.fit', version)

    expect(db.workouts).toHaveLength(1)
    expect(db.files).toMatchObject([{ id: 'second', workoutId: 'workout-1' }])
  })
})

describe('a summary with the start and the name of a stored one', () => {
  const summary = (values: object) =>
    fit(
      [
        {
          start_time: at(0),
          sport: 'training',
          total_timer_time: 1800,
          total_calories: 200,
          avg_heart_rate: 110,
          max_heart_rate: 140,
          ...values
        }
      ],
      []
    )
  const importTwo = async (second: any) => {
    db.files = ['first', 'second'].map((id) => ({
      id,
      filename: 'indoor.fit',
      fileData: Buffer.from(id),
      workoutId: null
    }))
    vi.mocked(parseFitFile).mockResolvedValueOnce(summary({}))
    await run({ fitFileId: 'first' })
    vi.mocked(parseFitFile).mockResolvedValueOnce(second)
    await run({ fitFileId: 'second' })
    return db.workouts.length
  }

  it.each([
    ['another sport and length', { sport: 'cycling', total_timer_time: 3600 }],
    [
      'another length, energy and heart rate',
      { total_timer_time: 3600, total_calories: 600, avg_heart_rate: 140, max_heart_rate: 175 }
    ]
  ])('is a workout of its own with %s', async (_name, values) => {
    expect(await importTwo(summary(values))).toBe(2)
  })

  it.each([
    ['the same values', {}],
    ['another sport for the same length', { sport: 'cycling' }],
    ['a corrected length', { total_timer_time: 1500 }],
    ['a trimmed end', { total_timer_time: 1500, total_calories: 170, avg_heart_rate: 112 }],
    ['corrected energy', { total_calories: 300 }]
  ])('updates the stored one with %s', async (_name, values) => {
    expect(await importTwo(summary(values))).toBe(1)
  })
})

describe('a refresh of a stored workout', () => {
  const position = { position_lat: 47.5, position_long: 19 }
  const session = (values = {}) => ({
    start_time: at(0),
    sport: 'running',
    total_timer_time: 40,
    ...values
  })
  const records = (from: number, values: (i: number) => object) =>
    [0, 1, 2, 3].map((i) => ({ timestamp: at(from + i * 10), elapsed_time: i * 10, ...values(i) }))

  beforeEach(async () => {
    db.files = [{ id: 'old', filename: 'a.fit', fileData: Buffer.from('a'), workoutId: null }]
    vi.mocked(parseFitFile).mockResolvedValue(
      fit(
        [session({ total_distance: 90, avg_heart_rate: 162, max_heart_rate: 170, avg_power: 233 })],
        records(0, (i) => ({ ...position, heart_rate: 160 + i, power: 230 + i, distance: i * 30 }))
      )
    )
    await run({ fitFileId: 'old', externalId: 'health_1' })
    db.files.push({ id: 'file-1', filename: 'a.fit', fileData: Buffer.from('b'), workoutId: null })
    vi.clearAllMocks()
    // Heart rate only, and its first sample comes later
    vi.mocked(parseFitFile).mockResolvedValue(
      fit(
        [session({ avg_heart_rate: 120 })],
        records(10, (i) => ({ heart_rate: 120 + i }))
      )
    )
  })
  const refresh = () => run({ externalId: 'health_1' })

  it('replaces what the new file holds and keeps the rest, streams and summaries alike', async () => {
    await expect(refresh()).resolves.toMatchObject({ success: true })

    expect(db.workouts).toMatchObject([
      { averageHr: 120, maxHr: 123, averageWatts: 233, distanceMeters: 90 }
    ])
    expect(db.streams.get('workout-1')).toMatchObject({
      time: [0, 10, 20, 30, 40],
      heartrate: [0, 120, 121, 122, 123],
      watts: [230, 231, 232, 233, 233],
      distance: [0, 30, 60, 90, 90],
      latlng: Array(5).fill([47.5, 19]),
      extrasMeta: { recordsStart: at(0).toISOString() }
    })
    expect(db.files).toMatchObject([{ id: 'file-1', workoutId: 'workout-1' }])

    const streams = structuredClone(db.streams.get('workout-1'))
    db.files[0].workoutId = null
    await refresh()
    expect(db.streams.get('workout-1')).toMatchObject({
      time: streams.time,
      heartrate: streams.heartrate,
      watts: streams.watts,
      latlng: streams.latlng
    })
  })

  it.each([
    ['zero in the summary and in every sample', { total_distance: 0 }, { distance: 0 }],
    ['zero in the summary only', { total_distance: 0 }, {}]
  ])('keeps the stored distance when the new one is %s', async (_name, values, sample) => {
    vi.mocked(parseFitFile).mockResolvedValue(
      fit(
        [session({ avg_heart_rate: 120, ...values })],
        records(0, () => ({ heart_rate: 120, ...sample }))
      )
    )
    await refresh()

    expect(db.workouts).toMatchObject([{ averageHr: 120, distanceMeters: 90 }])
    expect(db.streams.get('workout-1').distance).toEqual([0, 30, 60, 90])
  })

  it.each([
    ['a stream end', undefined, 90],
    ['the total of the platform', 95, 95]
  ])('keeps a distance that covers more of the workout than %s', async (_name, total, expected) => {
    vi.mocked(parseFitFile).mockResolvedValue(
      fit(
        [session({ total_distance: total ?? 5 })],
        [0, 2, 4, 40].map((i) => ({
          timestamp: at(i),
          elapsed_time: i,
          heart_rate: 120,
          distance: Math.min(i, 4) * 1.25,
          ...(i < 4 ? { speed: 1.25 } : {})
        }))
      )
    )
    await refresh()

    expect(db.workouts).toMatchObject([{ distanceMeters: expected }])
    expect(db.streams.get('workout-1').distance.at(-1)).toBe(90)
  })

  it('stores fresh totals from both the first FIT and the merged replacement', async () => {
    expect(db.streams.get('workout-1')).toMatchObject({
      hrZoneTimes: [0, 0, 10, 30, 0],
      powerZoneTimes: [0, 0, 0, 40, 0]
    })
    await refresh()
    expect(db.streams.get('workout-1')).toMatchObject({
      hrZoneTimes: [10, 30, 0, 0, 0],
      powerZoneTimes: [0, 0, 0, 50, 0]
    })
  })
  it('drops the zone times of the replaced streams', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce({
      hrZones: [],
      powerZones: []
    } as any)
    Object.assign(db.streams.get('workout-1'), { hrZoneTimes: [1], powerZoneTimes: [1] })
    await refresh()
    expect(vi.mocked(workoutStreamRepository.upsert).mock.calls[0]![1]).toMatchObject({
      hrZoneTimes: Prisma.DbNull,
      powerZoneTimes: Prisma.DbNull
    })
  })

  it.each([
    ['older first', ['file-1', 'file-2']],
    ['newer first', ['file-2', 'file-1']]
  ])('ends with the newest of two files imported side by side, %s', async (_name, order) => {
    Object.assign(db.files[0], { createdAt: at(0) })
    Object.assign(db.files[1], { createdAt: at(100) })
    db.files.push({
      id: 'file-2',
      filename: 'a.fit',
      fileData: Buffer.from('c'),
      workoutId: null,
      createdAt: at(200)
    })
    vi.mocked(parseFitFile).mockImplementation(async (data) => {
      const heartRate = data.toString() === 'c' ? 150 : 120
      return fit(
        [session({ avg_heart_rate: heartRate })],
        records(0, () => ({ heart_rate: heartRate }))
      )
    })

    const results = await Promise.all(
      order.map((fitFileId) => run({ fitFileId, externalId: 'health_1' }))
    )

    expect(results).toMatchObject(Array(2).fill({ success: true, workoutId: 'workout-1' }))
    expect(db.workouts).toMatchObject([{ averageHr: 150 }])
    expect(db.streams.get('workout-1').heartrate).toEqual([150, 150, 150, 150])
    expect(db.files).toMatchObject([{ id: 'file-2', workoutId: 'workout-1' }])
  })

  it('ends without an error when a newer file has replaced this one', async () => {
    db.files.pop()
    await expect(refresh()).resolves.toMatchObject({ success: false })
  })

  it.each([
    ['streams', () => vi.mocked(workoutStreamRepository.upsert)],
    ['load', () => vi.mocked(calculateWorkoutStress)]
  ])('does not count as processed when the %s could not be saved', async (_name, failing) => {
    failing().mockRejectedValueOnce(new Error('connection lost'))

    await expect(refresh()).rejects.toThrow('connection lost')
    expect(db.files).toMatchObject([
      // The workout may hold a part of the new file, so the old one is marked as being replaced.
      { id: 'old', workoutId: 'workout-1', createdAt: new Date(0) },
      { id: 'file-1', workoutId: null }
    ])

    await expect(refresh()).resolves.toMatchObject({ success: true })
    expect(db.files).toMatchObject([{ id: 'file-1', workoutId: 'workout-1' }])
  })

  it('still knows the clock of the old streams after a failed attempt', async () => {
    // Streams from before their start was kept have only their file to tell it.
    db.streams.get('workout-1').extrasMeta = {}
    vi.mocked(parseFitFile).mockImplementation(async (data) =>
      data.toString() === 'a'
        ? fit(
            [session()],
            records(0, () => position)
          )
        : fit(
            [session()],
            records(10, () => ({ heart_rate: 120 }))
          )
    )
    vi.mocked(workoutStreamRepository.upsert).mockRejectedValueOnce(new Error('connection lost'))
    await expect(refresh()).rejects.toThrow('connection lost')

    await refresh()
    expect(db.streams.get('workout-1')).toMatchObject({
      time: [0, 10, 20, 30, 40],
      heartrate: [0, 120, 120, 120, 120],
      watts: [230, 231, 232, 233, 233]
    })
  })

  it('does not stretch two power readings over the time between them', async () => {
    const recorded = [0, 3600].map((second) => ({
      timestamp: at(second),
      elapsed_time: second,
      power: 280
    }))
    vi.mocked(parseFitFile).mockResolvedValue(fit([session()], recorded))
    db.files = [{ id: 'power', filename: 'a.fit', fileData: Buffer.from('p'), workoutId: null }]
    await run({ fitFileId: 'power', externalId: 'health_2' })
    db.files.push({ id: 'file-1', filename: 'a.fit', fileData: Buffer.from('b'), workoutId: null })
    vi.mocked(parseFitFile).mockResolvedValue(
      fit(
        [session()],
        Array.from({ length: 721 }, (_, i) => ({
          timestamp: at(i * 5),
          elapsed_time: i * 5,
          heart_rate: 140
        }))
      )
    )
    await run({ externalId: 'health_2' })

    const { watts, extrasMeta } = db.streams.get('workout-2')
    expect(watts.filter((value: number) => value > 0).length).toBeLessThan(15)
    // The new file has no power, so what was measured is still that of the first one.
    expect(extrasMeta.powerReadings).toEqual({ readingSec: 2, stoppedSec: 0, coastingSec: 0 })
  })

  it('has nothing to do for a file that is processed', async () => {
    await refresh()
    vi.mocked(workoutStreamRepository.upsert).mockClear()

    await expect(refresh()).resolves.toMatchObject({ success: true, workoutId: 'workout-1' })
    expect(workoutStreamRepository.upsert).not.toHaveBeenCalled()
  })
})

describe('a FIT file of Wahoo', () => {
  it('updates the workout that the Wahoo summary created', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([{ start_time: at(0), sport: 'cycling' }], []))
    db.workouts = [{ id: 'summary', source: 'wahoo', externalId: '123' }]

    await run({ source: 'wahoo', externalId: '123', rawJson: { id: 123, workout_type_id: 12 } })

    expect(db.workouts).toHaveLength(1)
    expect(db.workouts[0]).toMatchObject({ id: 'summary', source: 'wahoo', type: 'VirtualRide' })
  })
})

describe('unreadable FIT files', () => {
  it('ends without an error and tells the uploader why', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([], []))

    const result = await run()

    expect(result).toEqual({
      success: false,
      filename: 'race.fit',
      message: expect.stringContaining('no readable activity data')
    })
    expect(createUserNotification).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ message: result.message })
    )
    expect(db.workouts).toEqual([])
  })

  it('stores the summary of a Wahoo workout instead', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([], []))
    const rawJson = { id: 123, workout_type_id: 0, starts: at(0).toISOString(), minutes: 60 }

    await expect(run({ source: 'wahoo', externalId: '123', rawJson })).resolves.toMatchObject({
      success: true
    })

    expect(db.workouts).toMatchObject([{ source: 'wahoo', externalId: '123', durationSec: 3600 }])
    expect(createUserNotification).not.toHaveBeenCalled()
  })

  it('treats a parser failure the same way', async () => {
    vi.mocked(parseFitFile).mockRejectedValue(new Error('Missing FIT in header'))
    vi.mocked(createUserNotification).mockRejectedValue(new Error('offline'))

    await expect(run()).resolves.toMatchObject({ success: false })
  })

  it('does not notify again for each Wahoo sync of the same file', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([], []))

    await expect(run({ source: 'wahoo' })).resolves.toMatchObject({ success: false })
    expect(createUserNotification).not.toHaveBeenCalled()
  })

  it('still throws when saving fails, so that the run is retried', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([{ start_time: at(0), sport: 'running' }], []))
    vi.mocked(prisma.fitFile.update).mockRejectedValueOnce(new Error('connection lost'))

    await expect(run()).rejects.toThrow('connection lost')
  })
})

describe('multisession FIT files', () => {
  const session = (sport: string, from: number, seconds: number, distance: number) => ({
    sport,
    start_time: at(from),
    total_elapsed_time: seconds,
    total_timer_time: seconds,
    total_distance: distance
  })
  const swim = session('swimming', 0, 100, 100)
  const transition = session('transition', 100, 20, 10)
  const bike = session('cycling', 120, 200, 2000)
  const run_ = session('running', 320, 100, 300)

  /** One record every ten seconds; the distance counts on or restarts with each session. */
  function recordsOf(sessions: any[], cumulative: boolean) {
    let before = 0
    return sessions.flatMap((part) => {
      const from = (part.start_time.getTime() - start) / 1000
      const offset = cumulative ? before : 0
      before += part.total_distance
      return Array.from({ length: part.total_timer_time / 10 }, (_, i) => ({
        timestamp: at(from + i * 10),
        elapsed_time: from + i * 10,
        distance: offset + (part.total_distance * (i + 1)) / (part.total_timer_time / 10),
        heart_rate: 100 + i,
        ...(part.sport === 'cycling' && { power: 200 })
      }))
    })
  }
  const all = [swim, transition, bike, run_]

  it.each([true, false])(
    'creates one workout per sport with its own streams (cumulative distance: %s)',
    async (cumulative) => {
      vi.mocked(parseFitFile).mockResolvedValue(fit(all, recordsOf(all, cumulative)))

      const result = await run()

      const rows = [...db.workouts].sort((a, b) => a.date - b.date)
      expect(rows.map((w) => [w.type, w.durationSec, w.distanceMeters])).toEqual([
        ['Swim', 100, 100],
        ['Ride', 200, 2000],
        ['Run', 100, 300]
      ])
      const streams = rows.map((w) => db.streams.get(w.id))
      expect(streams.map((s) => s.time.length)).toEqual([10, 20, 10])
      expect(streams.map((s) => s.time[0])).toEqual([0, 0, 0])
      expect(streams.map((s) => s.distance[0])).toEqual([10, 100, 30])
      expect(streams.map((s) => s.distance.at(-1))).toEqual([100, 2000, 300])
      expect(streams.map((s) => s.watts.length)).toEqual([0, 20, 0])
      expect(streams.map((s) => s.extrasMeta.sessionSummary.sport)).toEqual([
        'swimming',
        'cycling',
        'running'
      ])
      expect(result.workoutId).toBe(rows[0].id)
      expect(db.files[0].workoutId).toBe(rows[0].id)
    }
  )

  it('keeps the Wahoo summary after an unreadable file and reuses it for the first leg', async () => {
    db.workouts = [
      {
        id: 'summary',
        source: 'wahoo',
        externalId: '42',
        durationSec: 420,
        distanceMeters: 2410,
        averageWatts: 190,
        normalizedPower: 201,
        tss: 95,
        kilojoules: 900,
        elapsedTimeSec: 440,
        weightedAvgWatts: 194,
        tssEstimate: 70,
        intensity: 0.8,
        hrLoad: 63,
        averageHr: 144,
        averageCadence: 86,
        averageSpeed: 7
      }
    ]
    const payload = {
      source: 'wahoo',
      externalId: '42',
      rawJson: { id: 42, workout_type_id: 0, minutes: 7 }
    }
    vi.mocked(parseFitFile).mockResolvedValueOnce(fit([], []))
    await expect(run(payload)).resolves.toMatchObject({ success: true, workoutId: 'summary' })
    expect(db.workouts).toMatchObject([{ id: 'summary', durationSec: 420 }])
    for (let i = 0; i < 2; i++) {
      vi.mocked(parseFitFile).mockResolvedValueOnce(fit(all, recordsOf(all, true)))
      await expect(run(payload)).resolves.toMatchObject({ workoutId: 'summary' })
      expect(db.workouts).toHaveLength(3)
      expect(db.workouts[0]).toMatchObject({
        id: 'summary',
        type: 'Swim',
        durationSec: 100,
        averageWatts: null,
        normalizedPower: null,
        tss: null,
        kilojoules: null,
        elapsedTimeSec: null,
        weightedAvgWatts: null,
        tssEstimate: null,
        intensity: null,
        hrLoad: null,
        averageHr: 104,
        averageCadence: null,
        averageSpeed: null
      })
      expect(db.workouts.reduce((sum, row) => sum + row.distanceMeters, 0)).toBe(2400)
      expect(db.streams.size).toBe(3)
    }
  })

  it.each([undefined, '42'])('updates the same workouts on a second run (id %s)', async (id) => {
    vi.mocked(parseFitFile).mockResolvedValue(fit(all, recordsOf(all, true)))

    await run({ externalId: id })
    const ids = db.workouts.map((w) => w.externalId)
    // As after a run that stopped just before the end
    db.files[0].workoutId = null
    await run({ externalId: id })

    const base = id ?? `fit_${start}_race_fit`
    expect(ids.sort()).toEqual([base, `${base}_session_2`, `${base}_session_3`])
    expect(db.workouts).toHaveLength(3)
  })

  describe('with a leg that the athlete deleted', () => {
    beforeEach(async () => {
      vi.mocked(parseFitFile).mockResolvedValue(fit(all, recordsOf(all, true)))
    })
    const deleteRun = () => {
      db.workouts = db.workouts.filter((workout) => workout.type !== 'Run')
    }

    it('stays without it when the import is repeated', async () => {
      await run()
      deleteRun()
      await run()
      expect(db.workouts.map((w) => w.type).sort()).toEqual(['Ride', 'Swim'])
    })

    it('stays without it when Wahoo sends the file again', async () => {
      const payload = { source: 'wahoo', externalId: '42' }
      await run(payload)
      deleteRun()
      await run(payload)
      expect(db.workouts.map((w) => w.type).sort()).toEqual(['Ride', 'Swim'])
    })

    it('gets it back when the athlete uploads the file again, and nothing else changes', async () => {
      await run()
      deleteRun()
      const others = structuredClone(db.workouts)
      vi.mocked(workoutStreamRepository.upsert).mockClear()

      await expect(run({ restoreDeleted: true })).resolves.not.toHaveProperty('unchanged')
      expect(db.workouts).toMatchObject([
        ...others,
        { type: 'Run', externalId: `fit_${start}_race_fit_session_3` }
      ])
      expect(workoutStreamRepository.upsert).toHaveBeenCalledOnce()

      await expect(run({ restoreDeleted: true })).resolves.toMatchObject({ unchanged: true })
      expect(db.workouts).toHaveLength(3)
    })
  })

  it('keeps the id of the whole file when it starts with a transition', async () => {
    const parts = [session('transition', 0, 20, 10), session('running', 20, 100, 300)]
    vi.mocked(parseFitFile).mockResolvedValue(fit(parts, recordsOf(parts, true)))

    await run()

    expect(db.workouts).toMatchObject([{ type: 'Run', externalId: `fit_${start}_race_fit` }])
  })

  it('links the file only after every session is stored', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit(all, recordsOf(all, true)))
    vi.mocked(workoutStreamRepository.upsert).mockRejectedValueOnce(new Error('connection lost'))

    await expect(run()).rejects.toThrow('connection lost')
    expect(db.files[0].workoutId).toBeNull()
  })

  it('keeps every record of a single-session file, also outside the session range', async () => {
    const records = recordsOf([swim, bike], true)
    vi.mocked(parseFitFile).mockResolvedValue(fit([swim], records))

    await run()

    expect(db.workouts).toMatchObject([{ externalId: `fit_${start}_race_fit`, type: 'Swim' }])
    const streams = db.streams.get(db.workouts[0].id)
    expect(streams.time).toEqual(records.map((record) => record.elapsed_time))
    expect(streams.distance).toEqual(records.map((record) => record.distance))
  })

  it('still rebuilds a workout from records alone', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([], recordsOf([swim], true)))

    await run()

    expect(db.workouts).toMatchObject([{ externalId: `fit_${start}_race_fit`, type: 'Other' }])
  })

  it('uses select: { id: true } when linking the fitFile without mutating the stored file row', async () => {
    vi.mocked(parseFitFile).mockResolvedValue(fit([swim], recordsOf([swim], true)))

    await run()

    expect(prisma.fitFile.update).toHaveBeenCalledWith({
      where: { id: 'file-1' },
      data: { workoutId: db.workouts[0].id },
      select: { id: true }
    })
    expect(db.files[0].fileData).toBeInstanceOf(Buffer)
  })
})

describe('a FIT file with gaps in what it states', () => {
  it('counts the pace without the pauses, and keeps them in the streams', async () => {
    const records = Array.from({ length: 122 }, (_, i) => {
      const second = i < 61 ? i * 5 : 900 + (i - 61) * 5
      return {
        timestamp: at(second),
        elapsed_time: second,
        distance: ((i < 61 ? i : i - 1) * 50) / 3,
        speed: 3.33
      }
    })
    vi.mocked(parseFitFile).mockResolvedValue({
      ...fit([{ start_time: at(0), sport: 'running', total_timer_time: 600 }], records),
      events: [
        { event: 'timer', event_type: 'stop_all', timestamp: at(300) },
        { event: 'timer', event_type: 'start', timestamp: at(900) }
      ]
    })
    await run()

    const streams = db.streams.get('workout-1')
    expect(streams.time.at(-1)).toBe(1200)
    expect(streams.avgPacePerKm).toBeCloseTo(5)
    expect(streams.lapSplits).toMatchObject([
      { paceSeconds: 300, endTime: 300 },
      { paceSeconds: 300, endTime: 1200 }
    ])
  })

  it('is dated by its records, and refused when nothing has a date', async () => {
    vi.mocked(parseFitFile).mockResolvedValueOnce(
      fit([{ sport: 'running' }], [{ timestamp: at(0) }, { timestamp: at(300) }])
    )
    await run()
    expect(db.workouts).toMatchObject([
      { date: at(0), durationSec: 300, externalId: `fit_${start}_race_fit` }
    ])

    db.files[0].workoutId = null
    vi.mocked(parseFitFile).mockResolvedValueOnce(fit([{ sport: 'running' }], []))
    await expect(run()).resolves.toMatchObject({ success: false })
    expect(createUserNotification).toHaveBeenCalledOnce()
  })

  it('leaves the values of the Wahoo summary that only we worked out', async () => {
    db.workouts = [
      {
        id: 'summary',
        source: 'wahoo',
        externalId: '123',
        averageHr: 131,
        averageCadence: null,
        durationSec: 0
      }
    ]
    const sample = { heart_rate: 140, cadence: 90 }
    vi.mocked(parseFitFile).mockResolvedValue(
      fit(
        [{ start_time: at(0), sport: 'cycling', max_heart_rate: 150 }],
        [
          { timestamp: at(0), ...sample },
          { timestamp: at(60), ...sample }
        ]
      )
    )
    await run({ source: 'wahoo', externalId: '123' })
    expect(db.workouts[0]).toMatchObject({
      averageHr: 131,
      maxHr: 150,
      averageCadence: 90,
      durationSec: 60
    })
  })
})

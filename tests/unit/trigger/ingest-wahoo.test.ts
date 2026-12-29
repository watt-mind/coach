import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import crypto from 'node:crypto'
import { prisma } from '../../../server/utils/db'
import { dispatchTask } from '../../../server/utils/task-dispatcher'
import { workoutRepository } from '../../../server/utils/repositories/workoutRepository'
import { calculateWorkoutStress } from '../../../server/utils/calculate-workout-stress'

import { fetchAllWahooWorkouts, ingestWahooTask } from '../../../trigger/ingest-wahoo'
import { fetchWahooWorkouts, normalizeWahooWorkout } from '../../../server/utils/wahoo'

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@trigger.dev/sdk/v3')>()
  return {
    ...actual,
    task: vi.fn((config) => config),
    logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
  }
})

vi.mock('../../../server/utils/wahoo', () => ({
  fetchWahooWorkouts: vi.fn(),
  normalizeWahooWorkout: vi.fn()
}))

function makeWorkout(id: number) {
  return { id, starts: '2026-01-01T00:00:00Z', minutes: 30 } as any
}

describe('fetchAllWahooWorkouts pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchWahooWorkouts).mockReset()
    vi.useRealTimers()
  })

  it('stops after descending starts and uploads both pass the window', async () => {
    const row = (id: number, day: string, upload = day) => ({
      ...makeWorkout(id),
      starts: day,
      created_at: upload
    })
    vi.mocked(fetchWahooWorkouts)
      .mockResolvedValueOnce({ workouts: [row(1, '2026-03-05'), row(2, '2026-03-02')], total: 6 })
      .mockResolvedValueOnce({
        workouts: [row(3, '2026-02-20', '2026-03-01'), row(4, '2026-02-16')],
        total: 6
      })
      .mockResolvedValueOnce({ workouts: [row(5, '2026-02-15'), row(6, '2026-02-14')], total: 6 })
    const result = await fetchAllWahooWorkouts({} as any, new Date('2026-03-01'))
    expect(result.map((w) => w.id)).toEqual([1, 2, 3])
    expect(fetchWahooWorkouts).toHaveBeenCalledTimes(2)
  })
  it('continues past out-of-order uploads and keeps a late arrival', async () => {
    const row = (id: number, day: string, upload = day) => ({
      ...makeWorkout(id),
      starts: day,
      created_at: upload
    })
    vi.mocked(fetchWahooWorkouts)
      .mockResolvedValueOnce({ workouts: [row(1, '2026-02-01'), row(2, '2026-02-02')], total: 3 })
      .mockResolvedValueOnce({ workouts: [row(3, '2026-01-30', '2026-03-04')], total: 3 })
    const result = await fetchAllWahooWorkouts({} as any, new Date('2026-03-01'))
    expect(result.map((w) => w.id)).toEqual([3])
  })
  it('follows pagination across multiple pages until a short page is returned', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => makeWorkout(i))
    const page2 = Array.from({ length: 100 }, (_, i) => makeWorkout(100 + i))
    const page3 = Array.from({ length: 37 }, (_, i) => makeWorkout(200 + i))

    vi.mocked(fetchWahooWorkouts)
      .mockResolvedValueOnce({ workouts: page1, total: 237 })
      .mockResolvedValueOnce({ workouts: page2, total: 237 })
      .mockResolvedValueOnce({ workouts: page3, total: 237 })

    const result = await fetchAllWahooWorkouts({} as any)

    expect(result).toHaveLength(237)
    expect(fetchWahooWorkouts).toHaveBeenCalledTimes(3)
    expect(fetchWahooWorkouts).toHaveBeenNthCalledWith(1, {}, 1, 100)
    expect(fetchWahooWorkouts).toHaveBeenNthCalledWith(2, {}, 2, 100)
    expect(fetchWahooWorkouts).toHaveBeenNthCalledWith(3, {}, 3, 100)
  })

  it('keeps paginating when Wahoo caps per_page below the requested page size', async () => {
    const page1 = Array.from({ length: 30 }, (_, i) => makeWorkout(i))
    const page2 = Array.from({ length: 30 }, (_, i) => makeWorkout(30 + i))
    const page3 = Array.from({ length: 15 }, (_, i) => makeWorkout(60 + i))

    vi.mocked(fetchWahooWorkouts)
      .mockResolvedValueOnce({ workouts: page1, total: 75 })
      .mockResolvedValueOnce({ workouts: page2, total: 75 })
      .mockResolvedValueOnce({ workouts: page3, total: 75 })

    vi.useFakeTimers()
    try {
      const resultPromise = fetchAllWahooWorkouts({} as any)
      await vi.runAllTimersAsync()
      const result = await resultPromise

      expect(result).toHaveLength(75)
      expect(fetchWahooWorkouts).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops as soon as the reported total has been collected', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => makeWorkout(i))
    const page2 = Array.from({ length: 100 }, (_, i) => makeWorkout(100 + i))

    vi.mocked(fetchWahooWorkouts)
      .mockResolvedValueOnce({ workouts: page1, total: 200 })
      .mockResolvedValueOnce({ workouts: page2, total: 200 })

    const result = await fetchAllWahooWorkouts({} as any)

    expect(result).toHaveLength(200)
    expect(fetchWahooWorkouts).toHaveBeenCalledTimes(2)
  })

  it('asks again for a page that is empty before the reported total', async () => {
    vi.mocked(fetchWahooWorkouts)
      .mockResolvedValueOnce({ workouts: [makeWorkout(1)], total: 2 })
      .mockResolvedValueOnce({ workouts: [], total: 2 })
      .mockResolvedValueOnce({ workouts: [makeWorkout(2)], total: 2 })

    await expect(fetchAllWahooWorkouts({} as any)).resolves.toHaveLength(2)
  })

  it('keeps what it has when the total counts workouts that are never listed', async () => {
    vi.mocked(fetchWahooWorkouts)
      .mockResolvedValueOnce({ workouts: [makeWorkout(1)], total: 2 })
      .mockResolvedValue({ workouts: [], total: 2 })

    await expect(fetchAllWahooWorkouts({} as any)).resolves.toHaveLength(1)
    expect(fetchWahooWorkouts).toHaveBeenCalledTimes(4)
  })

  it('stops immediately when the first page is empty', async () => {
    vi.mocked(fetchWahooWorkouts).mockResolvedValueOnce({ workouts: [], total: 0 })

    const result = await fetchAllWahooWorkouts({} as any)

    expect(result).toHaveLength(0)
    expect(fetchWahooWorkouts).toHaveBeenCalledTimes(1)
  })

  it('honors the safety cap and does not loop forever if the API misbehaves', async () => {
    // Simulate a misbehaving API that always returns a full page and never
    // lets `total` be reached, so the only thing that can stop the loop is
    // the hard cap on page count.
    vi.mocked(fetchWahooWorkouts).mockImplementation(async (_integration, page = 1) => ({
      workouts: Array.from({ length: 100 }, (_, i) => makeWorkout((page as number) * 1000 + i)),
      total: Number.MAX_SAFE_INTEGER
    }))

    vi.useFakeTimers()
    try {
      const resultPromise = fetchAllWahooWorkouts({} as any)
      await vi.runAllTimersAsync()
      const result = await resultPromise

      // 50 pages * 100 per page, per the safety cap.
      expect(result).toHaveLength(5000)
      expect(fetchWahooWorkouts).toHaveBeenCalledTimes(50)
    } finally {
      vi.useRealTimers()
    }
  })
})

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(), update: vi.fn() },
    workout: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    fitFile: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() }
  }
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { upsert: vi.fn() }
}))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))

describe('Wahoo FIT ownership', () => {
  const bytes = Buffer.from('identical downloaded FIT bytes')
  const hash = crypto.createHash('sha256').update(bytes).digest('hex')
  const foreignFile = {
    id: 'file-a',
    userId: 'user-a',
    hash,
    filename: 'original.fit',
    fileData: bytes,
    workoutId: 'workout-a'
  }
  let files: (typeof foreignFile)[]
  const workout = {
    ...makeWorkout(42),
    workout_summary: { file: { url: 'https://example.test/workout.fit' } }
  }
  const payload = { userId: 'user-b', startDate: '2026-01-01', endDate: '2026-01-02' }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(normalizeWahooWorkout).mockReturnValue({ externalId: '42' } as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({
      isNew: true,
      record: { id: 'summary-b' }
    } as any)
    files = [{ ...foreignFile, fileData: Buffer.from(bytes) }]
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      id: 'integration-b',
      ingestWorkouts: true
    } as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(fetchWahooWorkouts).mockResolvedValue({ workouts: [workout], total: 1 })
    // Model query filtering and persisted writes so a global hash lookup really
    // selects A's row and reproduces the ownership transfer.
    vi.mocked(prisma.fitFile.findFirst).mockImplementation(
      (async ({ where }: any) =>
        (files.find((file) =>
          Object.entries(where).every(([key, value]) => file[key as keyof typeof file] === value)
        ) as any) ?? null) as any
    )
    vi.mocked(prisma.fitFile.create).mockImplementation((async ({ data }: any) => {
      const file = { ...data, id: 'file-b', workoutId: null }
      files.push(file)
      return file
    }) as any)
    vi.mocked(prisma.fitFile.update).mockImplementation((async ({ where, data }: any) => {
      const file = files.find((file) => file.id === where.id)!
      Object.assign(file, data)
      return file as any
    }) as any)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: async () => Uint8Array.from(bytes).buffer
      })
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  function expectDispatch() {
    expect(dispatchTask).toHaveBeenLastCalledWith(
      'ingest-fit-file',
      {
        userId: 'user-b',
        fitFileId: 'file-b',
        source: 'wahoo',
        externalId: '42',
        rawJson: workout
      },
      { concurrencyKey: 'user-b', tags: ['user:user-b'] }
    )
  }

  it('discards the fetched history if the connection was replaced during the request', async () => {
    vi.mocked(fetchWahooWorkouts).mockImplementationOnce(async () => {
      vi.mocked(prisma.integration.findUnique).mockResolvedValue(null)
      return { workouts: [workout], total: 1 }
    })

    const result = await (ingestWahooTask as any).run(payload)

    expect(result.success).toBe(false)
    expect(result.message).toContain('disconnected')
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(prisma.integration.findUnique).toHaveBeenLastCalledWith({
      where: { id: 'integration-b' },
      select: { id: true }
    })
  })

  it('includes workouts started during webhook deduplication and preserves explicit ends', async () => {
    vi.useFakeTimers({ now: new Date('2026-01-01T00:01:00Z') })
    try {
      const startDate = '2025-12-25T23:59:00Z'
      const result = await (ingestWahooTask as any).run({ userId: payload.userId, startDate })
      expect(result.endDate).toBe('2026-01-01T00:01:00.000Z')
      expect(result.counts.workouts).toBe(1)
      const bounded = await (ingestWahooTask as any).run({
        ...payload,
        startDate,
        endDate: '2025-12-31T23:59:00Z'
      })
      expect(bounded.counts.workouts).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('creates B’s own file for identical bytes without changing A’s linked file', async () => {
    const result = await (ingestWahooTask as any).run(payload)

    expect(result.counts).toEqual({ workouts: 1, fitFiles: 1 })
    expect(files).toEqual([
      foreignFile,
      {
        id: 'file-b',
        userId: 'user-b',
        hash,
        filename: 'wahoo_42.fit',
        fileData: bytes,
        workoutId: null
      }
    ])
    expect(prisma.fitFile.update).not.toHaveBeenCalled()
    expectDispatch()
    expect(workoutRepository.upsert).toHaveBeenCalledExactlyOnceWith(
      'user-b',
      'wahoo',
      '42',
      { externalId: '42' },
      { externalId: '42' }
    )
    expect(workoutRepository.upsert).toHaveBeenCalledBefore(vi.mocked(dispatchTask))
    expect(calculateWorkoutStress).toHaveBeenCalledWith('summary-b', 'user-b')
  })

  it('counts no additional workout when enriching an existing summary or first leg', async () => {
    vi.mocked(workoutRepository.upsert).mockResolvedValue({
      isNew: false,
      record: { id: 'w' }
    } as any)
    const result = await (ingestWahooTask as any).run(payload)
    expect(result.counts).toEqual({ workouts: 0, fitFiles: 1 })
    expectDispatch()
  })

  it('reuses B’s file on retry even when A’s matching hash appears first', async () => {
    files.push({ ...foreignFile, id: 'file-b', userId: 'user-b', workoutId: 'workout-b' })
    await (ingestWahooTask as any).run(payload)
    await (ingestWahooTask as any).run(payload)

    expect(files).toHaveLength(2)
    expect(files[0]).toEqual(foreignFile)
    expect(files[1]).toMatchObject({
      id: 'file-b',
      userId: 'user-b',
      workoutId: 'workout-b',
      fileData: bytes
    })
    expect(prisma.fitFile.create).not.toHaveBeenCalled()
    expect(prisma.fitFile.update).toHaveBeenCalledWith({
      where: { id: 'file-b' },
      data: {
        userId: 'user-b',
        filename: 'wahoo_42.fit',
        fileData: bytes,
        createdAt: expect.any(Date)
      }
    })
    expect(dispatchTask).toHaveBeenCalledTimes(2)
    expectDispatch()
  })

  it.each([
    ['imports a ride after an equally long walk', 'Walk', 1],
    ['skips a copy of the same sport', 'VirtualRide', 0]
  ])('%s', async (_name, type, dispatched) => {
    const activity = { date: new Date(workout.starts), durationSec: 240, type: 'Ride' }
    vi.mocked(normalizeWahooWorkout).mockReturnValue(activity as any)
    const date = new Date(activity.date.getTime() - 240_000)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { id: 'i', type, durationSec: 240, date }
    ] as any)
    await (ingestWahooTask as any).run(payload)
    expect(dispatchTask).toHaveBeenCalledTimes(dispatched)
  })

  it('checks one duration window immediately before importing a Wahoo workout', async () => {
    await expect((ingestWahooTask as any).run(payload)).resolves.toMatchObject({
      skipped: 0,
      counts: { workouts: 1, fitFiles: 1 }
    })
    const reads = vi
      .mocked(prisma.workout.findMany)
      .mock.calls.filter(([args]) => args?.where?.source === 'intervals')
    expect(reads).toHaveLength(1)
    expect(reads[0]![0]?.where).toEqual({
      userId: payload.userId,
      source: 'intervals',
      date: { gte: new Date('2025-12-31T23:55:00Z'), lte: new Date('2026-01-01T00:05:00Z') },
      durationSec: { gte: 1740, lte: 1860 }
    })
  })

  it('skips the summary and file if an Intervals copy is present at import', async () => {
    vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where }: any) =>
      where.source === 'intervals' && where.date
        ? [{ id: 'new', type: 'Ride', date: new Date(workout.starts), durationSec: 1800 }]
        : []) as any)
    await expect((ingestWahooTask as any).run(payload)).resolves.toMatchObject({
      skipped: 1,
      counts: { workouts: 0, fitFiles: 0 }
    })
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('leaves measurements from a linked file intact when the summary is repeated', async () => {
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      id: 'summary-b',
      fitFile: { id: 'file-b' }
    } as any)
    vi.mocked(normalizeWahooWorkout).mockReturnValueOnce({
      externalId: '42',
      title: 'Ride',
      durationSec: 3600,
      distanceMeters: 30000,
      averageWatts: 180,
      normalizedPower: 190
    } as any)
    await (ingestWahooTask as any).run(payload)
    const update = vi.mocked(workoutRepository.upsert).mock.calls[0]![4]
    expect({
      ...{ durationSec: 3500, distanceMeters: 29900, averageWatts: 200, normalizedPower: 210 },
      ...update
    }).toEqual({
      externalId: '42',
      title: 'Ride',
      durationSec: 3500,
      distanceMeters: 29900,
      averageWatts: 200,
      normalizedPower: 210
    })
  })

  it('does not reapply whole-race totals or a transition start to the first leg', async () => {
    vi.mocked(prisma.workout.findFirst).mockResolvedValueOnce({ id: 'leg2' } as any)
    vi.mocked(normalizeWahooWorkout).mockReturnValueOnce({
      externalId: '42',
      date: new Date(workout.starts),
      title: 'Race',
      durationSec: 3600,
      tss: 80,
      calories: 500,
      type: 'Other'
    } as any)
    await (ingestWahooTask as any).run(payload)
    expect(vi.mocked(workoutRepository.upsert).mock.calls[0]![4]).toEqual({
      externalId: '42',
      title: 'Race'
    })
  })

  it('drops nulls and an unknown sport from a summary update', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, statusText: 'Unavailable' } as Response)
    const summary = { externalId: '42', type: 'Other', tss: null }
    vi.mocked(normalizeWahooWorkout).mockReturnValue(summary as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({ record: { id: 'w' } } as any)

    await (ingestWahooTask as any).run(payload)

    expect(vi.mocked(workoutRepository.upsert).mock.calls[0]![4]).toEqual({ externalId: '42' })
  })

  it('falls back to summary ingestion when the FIT download fails', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, statusText: 'Unavailable' } as Response)
    vi.mocked(normalizeWahooWorkout).mockReturnValue({ externalId: '42' } as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({
      isNew: true,
      record: { id: 'summary-b' }
    } as any)

    const result = await (ingestWahooTask as any).run(payload)

    expect(result.counts).toEqual({ workouts: 1, fitFiles: 0 })
    expect(files).toEqual([foreignFile])
    expect(prisma.fitFile.findFirst).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(workoutRepository.upsert).toHaveBeenCalledWith(
      'user-b',
      'wahoo',
      '42',
      { externalId: '42' },
      { externalId: '42' }
    )
    expect(calculateWorkoutStress).toHaveBeenCalledWith('summary-b', 'user-b')
  })
})

describe('Wahoo workout import setting', () => {
  const payload = { userId: 'user-1', startDate: '2026-01-01', endDate: '2026-01-02' }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      id: 'integration-1',
      ingestWorkouts: false
    } as any)
  })

  it('imports nothing when workout import is switched off', async () => {
    const result = await (ingestWahooTask as any).run(payload)

    expect(result).toMatchObject({ success: true, counts: { workouts: 0 } })
    expect(fetchWahooWorkouts).not.toHaveBeenCalled()
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

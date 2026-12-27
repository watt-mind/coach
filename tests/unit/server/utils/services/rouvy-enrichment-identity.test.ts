import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ingestRouvyFitFile } from '../../../../../server/utils/services/rouvyService'
import { fetchRouvyActivities, normalizeRouvyActivity } from '../../../../../server/utils/rouvy'
import { ingestRouvyTask } from '../../../../../trigger/ingest-rouvy'

const { rows, streams, prismaMock } = vi.hoisted(() => {
  const rows: any[] = []
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, expected]: [string, any]) => {
      if (typeof expected === 'string') return row[key] === expected
      if (key !== 'externalId') return true
      return row[key].startsWith(expected.startsWith) && row[key].endsWith(expected.endsWith)
    })
  return {
    rows,
    streams: new Map<string, unknown>(),
    prismaMock: {
      integration: { findUnique: vi.fn(async () => ({ id: 'integration-1' })) },
      fitFile: {
        findFirst: vi.fn(async (): Promise<{ id: string } | null> => null),
        upsert: vi.fn()
      },
      workout: {
        findUnique: vi.fn(async () => null),
        // The guard for sources of high priority
        findMany: vi.fn(async (): Promise<any[]> => []),
        findFirst: vi.fn(async ({ where }: any) => rows.find((row) => matches(row, where)) ?? null),
        update: vi.fn(async ({ where, data }: any) =>
          Object.assign(
            rows.find((row) => row.id === where.id),
            data
          )
        )
      }
    }
  }
})

vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshFuelingAfterImport: (_userId: string, _action: string, run: () => unknown) => run(),
  withFuelingRefresh: (_action: string, run: unknown) => run
}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: unknown) => definition,
  queue: (definition: unknown) => definition,
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../../../../trigger/init', () => ({}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: prismaMock }))
vi.mock('../../../../../server/utils/integration-sync-status', () => ({
  writeSyncStatus: vi.fn(async () => true),
  integrationDisconnectedResult: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: vi.fn(
      async (userId: string, source: string, externalId: string, data: any, update: any) => {
        const existing = rows.find(
          (row) => row.userId === userId && row.source === source && row.externalId === externalId
        )
        if (existing) return { record: Object.assign(existing, update), isNew: false }
        const record = { ...data, id: `workout-${rows.length + 1}`, userId, source, externalId }
        rows.push(record)
        return { record, isNew: true }
      }
    ),
    updateFromImport: vi.fn(async (id: string, build: (stored: any) => any) => {
      const row = rows.find((row) => row.id === id)
      return Object.assign(row!, build(row))
    })
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    upsert: vi.fn(async (id: string, data: unknown) => streams.set(id, data))
  }
}))
vi.mock('../../../../../server/utils/rouvy', () => ({
  fetchRouvyActivities: vi.fn(async () => [
    { activityId: '789', startDateUTC: '2026-03-10T08:00:00Z', movingTimeSeconds: 3600 }
  ]),
  normalizeRouvyActivity: vi.fn((_activity: unknown, userId: string) => ({
    userId,
    source: 'rouvy',
    externalId: 'rouvy_789'
  })),
  fetchRouvyActivityFitFile: vi.fn(async () => Buffer.from('fit'))
}))
vi.mock('../../../../../server/utils/fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/fit')>()),
  parseFitFile: vi.fn(async () => ({
    sessions: [{ sport: 'cycling', start_time: '2026-03-10T08:00:00Z', total_timer_time: 3600 }],
    records: []
  })),
  extractFitStreams: vi.fn(() => ({})),
  extractFitExtrasMeta: vi.fn(() => ({}))
}))

const sync = () =>
  (ingestRouvyTask as any).run({
    userId: 'user-1',
    startDate: '2026-03-01',
    endDate: '2026-03-11'
  })
const enrich = () =>
  ingestRouvyFitFile({ userId: 'user-1', workoutId: rows[0].id, activityId: '789' })

describe('ROUVY FIT enrichment identity', () => {
  beforeEach(() => {
    prismaMock.workout.findMany.mockReset()
    rows.length = 0
    streams.clear()
  })

  it.each([null, 0, 72])(
    'keeps the recorded load unless ROUVY supplies a load (%s)',
    async (load) => {
      await sync()
      Object.assign(rows[0], { tss: 88, trainingLoad: null })
      prismaMock.fitFile.findFirst.mockResolvedValueOnce({ id: 'file' })
      vi.mocked(normalizeRouvyActivity).mockReturnValueOnce({
        externalId: 'rouvy_789',
        tss: load,
        trainingLoad: load
      } as any)
      await sync()
      expect(rows[0].tss).toBe(load || 88)
    }
  )

  it('checks a single window for FIT and Intervals copies before importing a ROUVY workout', async () => {
    await expect(sync()).resolves.toMatchObject({ skipped: 0, counts: { workouts: 1 } })
    expect(rows).toHaveLength(1)
    expect(prismaMock.workout.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          source: { in: ['fit_file', 'intervals'] },
          date: { gte: new Date('2026-03-10T07:55:00Z'), lte: new Date('2026-03-10T08:05:00Z') },
          durationSec: { gte: 3540, lte: 3660 }
        }
      })
    )
  })

  it('skips a FIT copy present at import', async () => {
    prismaMock.workout.findMany.mockResolvedValueOnce([
      {
        id: 'new',
        source: 'fit_file',
        type: 'Ride',
        date: new Date('2026-03-10T08:00:00Z'),
        durationSec: 3600
      }
    ])
    await expect(sync()).resolves.toMatchObject({ skipped: 1, counts: { workouts: 0 } })
    expect(rows).toHaveLength(0)
  })

  it('checks the next ride after the previous import lets a FIT copy arrive', async () => {
    vi.mocked(fetchRouvyActivities).mockResolvedValueOnce([
      { activityId: '789', startDateUTC: '2026-03-10T08:00:00Z', movingTimeSeconds: 3600 },
      { activityId: '790', startDateUTC: '2026-03-10T10:00:00Z', movingTimeSeconds: 3600 }
    ] as any)
    prismaMock.workout.findMany.mockImplementation(async () =>
      rows.length
        ? [
            {
              id: 'new',
              source: 'fit_file',
              type: 'Ride',
              date: new Date('2026-03-10T10:00:00Z'),
              durationSec: 3600
            }
          ]
        : []
    )
    await expect(sync()).resolves.toMatchObject({ skipped: 1, counts: { workouts: 1 } })
    expect(prismaMock.workout.findMany).toHaveBeenCalledTimes(2)
    expect(rows).toHaveLength(1)
  })

  it('keeps one workout across sync, enrichment and resync', async () => {
    await sync()
    await enrich()
    await sync()

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'rouvy', externalId: 'rouvy_789', durationSec: 3600 })
    expect(streams.has(rows[0].id)).toBe(true)
  })

  it.each([
    ['imports a ride after an equally long run', 'Run', 1],
    ['skips a copy of the same sport', 'Ride', 0]
  ])('%s', async (_name, type, imported) => {
    vi.mocked(fetchRouvyActivities).mockResolvedValueOnce([
      { activityId: '789', startDateUTC: '2026-03-10T08:04:00Z', movingTimeSeconds: 240 }
    ] as any)
    prismaMock.workout.findMany.mockResolvedValueOnce([
      { id: 'other', type, durationSec: 240, date: new Date('2026-03-10T08:00:00Z') }
    ])
    await sync()
    expect(rows).toHaveLength(imported)
  })

  it('matches a workout whose externalId was already overwritten', async () => {
    rows.push({
      id: 'workout-old',
      userId: 'user-1',
      source: 'rouvy',
      externalId: 'fit_1773129600000_rouvy_789_fit'
    })

    await sync()

    expect(rows).toHaveLength(1)
    expect(rows[0].externalId).toBe('rouvy_789')
  })
})

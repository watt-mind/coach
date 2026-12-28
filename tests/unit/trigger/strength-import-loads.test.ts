import { beforeEach, it, expect, vi } from 'vitest'
import { ingestHevyTask } from '../../../trigger/ingest-hevy'
import { ingestLiftosaurTask } from '../../../trigger/ingest-liftosaur'

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userIngestionQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (config: any) => config,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/sync-follow-ups', () => ({
  withSyncFollowUps: (_: string, run: unknown) => run
}))
vi.mock('../../../server/utils/integration-sync-status', () => ({
  writeSyncStatus: async () => true
}))
vi.mock('../../../server/utils/workout-ftp', () => ({ findWorkoutFtp: async () => null }))
vi.mock('../../../server/utils/normalize-tss', () => ({
  normalizeTSS: async () => ({ tss: null })
}))
const sync = vi.hoisted(() => ({
  days: [1],
  noDuration: false,
  failedDay: 0,
  loadRuns: vi.fn(),
  prior: new Map<string, any>()
}))
vi.mock('../../../server/utils/hevy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/hevy')>()),
  fetchHevyWorkouts: async () => ({
    workouts: sync.days.map((day) => ({
      id: String(day),
      title: 'Lift',
      start_time: `2026-03-0${day}T10:00:00Z`,
      end_time: sync.noDuration ? `2026-03-0${day}T10:00:00Z` : `2026-03-0${day}T11:00:00Z`,
      exercises: []
    }))
  })
}))
vi.mock('../../../server/utils/liftosaur', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/liftosaur')>()),
  fetchAllLiftosaurHistory: async () =>
    sync.days.map((day) => ({
      id: day,
      text: `2026-03-0${day}T10:00:00Z / duration: 45m / exercises: {\nSquat / 3x5 100kg\n}`
    }))
}))
const rows = vi.hoisted(() => new Map<string, any>())
vi.mock('../../../server/utils/db', () => {
  const db = {
    user: { findUnique: async () => ({ timezone: 'UTC' }) },
    integration: {
      findUnique: async () => ({
        id: 'int',
        accessToken: 'test',
        ingestWorkouts: true,
        settings: {}
      }),
      update: vi.fn()
    },
    workout: {
      findFirst: async () => null,
      findUnique: async ({ where }: any) =>
        rows.get(where.id) ?? sync.prior.get(where.userId_source_externalId?.externalId) ?? null,
      upsert: async ({ create }: any) => {
        if (Number(create.externalId) === sync.failedDay) throw new Error('import interrupted')
        const row = {
          ...sync.prior.get(create.externalId),
          ...create,
          id: create.externalId === '1' ? create.source : create.source + create.externalId
        }
        rows.set(row.id, row)
        return row
      },
      findMany: async () => [...rows.values()]
    },
    wellness: { findMany: async () => [], findFirst: async () => null },
    workoutExercise: {
      findMany: async () => [],
      deleteMany: vi.fn(),
      create: async () => ({ id: 'set' })
    },
    workoutSet: { createMany: vi.fn() },
    exercise: { upsert: async () => ({ id: 'exercise' }) },
    $transaction: async (fn: any): Promise<any> => (Array.isArray(fn) ? Promise.all(fn) : fn(db)),
    $queryRaw: async () => [],
    $executeRaw: async (sql: TemplateStringsArray, value: string) => {
      if (sql[0]?.includes('pg_advisory_xact_lock')) sync.loadRuns()
      if (sql[0]?.includes('UPDATE "Workout"'))
        for (const row of JSON.parse(value)) Object.assign(rows.get(row.id), row)
    }
  }
  return { prisma: db }
})

beforeEach(() => {
  rows.clear()
  sync.noDuration = false
  sync.days = [1]
  sync.prior.clear()
  sync.failedDay = 0
  sync.loadRuns.mockReset()
})
it.each([
  ['hevy', ingestHevyTask, 40],
  ['liftosaur', ingestLiftosaurTask, 30]
] as const)('updates fitness and fatigue from %s', async (source, task, load) => {
  await (task as any).run({ userId: 'u', startDate: '2026-03-01', endDate: '2026-03-03' })
  expect(rows.get(source)).toMatchObject({ tss: load, ctl: load / 42, atl: load / 7 })
})

it('stores daily fitness even when a session has no duration for an estimate', async () => {
  sync.noDuration = true
  await (ingestHevyTask as any).run({ userId: 'u' })
  expect(rows.get('hevy')).toMatchObject({ ctl: 0, atl: 0 })
})
for (const [source, task, load] of [
  ['hevy', ingestHevyTask, 40],
  ['liftosaur', ingestLiftosaurTask, 30]
] as const) {
  const run = () =>
    (task as any).run({ userId: 'u', startDate: '2026-03-01', endDate: '2026-03-05' })
  it(`stores both days' loads in one recalculation after an interrupted ${source} sync`, async () => {
    sync.days = [2, 1, 3]
    sync.failedDay = 3
    await expect(run()).rejects.toThrow('import interrupted')
    expect(sync.loadRuns).toHaveBeenCalledOnce()
    expect(rows.get(source)).toMatchObject({ ctl: load / 42, atl: load / 7 })
    expect(rows.get(source + '2').ctl).toBeCloseTo(load / 42 + (load - load / 42) / 42)
    expect(rows.get(source + '2').atl).toBeCloseTo(load / 7 + (load - load / 7) / 7)
  })
  it(`skips an unchanged ${source} load but repairs missing fitness`, async () => {
    const previous = {
      date: new Date('2026-03-01T10:00:00Z'),
      tss: load,
      ctl: load / 42,
      atl: load / 7,
      manuallyEditedFields: []
    }
    sync.prior.set('1', previous)
    await run()
    expect(sync.loadRuns).not.toHaveBeenCalled()
    sync.prior.set('1', { ...previous, ctl: null })
    await run()
    expect(sync.loadRuns).toHaveBeenCalledOnce()
    expect(rows.get(source)).toMatchObject({ ctl: load / 42, atl: load / 7 })
  })
  it(`keeps ${source} imports on a load failure`, async () => {
    sync.days = [2, 1]
    sync.loadRuns.mockImplementationOnce(() => {
      throw new Error('load unavailable')
    })
    await expect(run()).resolves.toMatchObject({ success: true })
    expect(rows.size).toBe(2)
    expect(sync.loadRuns).toHaveBeenCalledOnce()
  })
  it(`includes the old day of a moved ${source} session`, async () => {
    sync.days = [2, 3]
    const date = new Date('2026-03-01T12:00Z')
    rows.set('other', { id: 'other', source: 'manual', date, tss: 21 })
    sync.prior.set('3', { date, tss: load, manuallyEditedFields: [] })
    await run()
    expect(rows.get('other')).toMatchObject({ ctl: 0.5, atl: 3 })
    expect(sync.loadRuns).toHaveBeenCalledOnce()
  })
}

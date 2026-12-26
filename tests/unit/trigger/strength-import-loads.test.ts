import { it, expect, vi } from 'vitest'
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
vi.mock('../../../server/utils/hevy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/hevy')>()),
  fetchHevyWorkouts: async () => ({
    workouts: [
      {
        id: 'hevy',
        title: 'Lift',
        start_time: '2026-03-01T10:00:00Z',
        end_time: '2026-03-01T11:00:00Z',
        exercises: []
      }
    ]
  })
}))
vi.mock('../../../server/utils/liftosaur', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/liftosaur')>()),
  fetchAllLiftosaurHistory: async () => [
    { id: 1, text: '2026-03-01T10:00:00Z / duration: 45m / exercises: {\nSquat / 3x5 100kg\n}' }
  ]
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
      findUnique: async ({ where }: any) => rows.get(where.id) ?? null,
      upsert: async ({ create }: any) => {
        const row = { ...create, id: create.source }
        rows.set(row.id, row)
        return row
      },
      findMany: async () => [...rows.values()]
    },
    wellness: { findMany: async () => [], findFirst: async () => null },
    workoutExercise: { deleteMany: vi.fn(), create: async () => ({ id: 'set' }) },
    workoutSet: { createMany: vi.fn() },
    exercise: { upsert: async () => ({ id: 'exercise' }) },
    $transaction: async (fn: any): Promise<any> => (Array.isArray(fn) ? Promise.all(fn) : fn(db)),
    $executeRaw: async (sql: TemplateStringsArray, value: string) => {
      if (sql[0]?.includes('UPDATE "Workout"'))
        for (const row of JSON.parse(value)) Object.assign(rows.get(row.id), row)
    }
  }
  return { prisma: db }
})

it.each([
  ['hevy', ingestHevyTask, 40],
  ['liftosaur', ingestLiftosaurTask, 30]
] as const)('updates fitness and fatigue from %s', async (source, task, load) => {
  rows.clear()
  await (task as any).run({ userId: 'u', startDate: '2026-03-01', endDate: '2026-03-03' })
  expect(rows.get(source)).toMatchObject({ tss: load, ctl: load / 42, atl: load / 7 })
})

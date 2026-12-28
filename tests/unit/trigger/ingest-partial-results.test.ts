import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ingestHevyTask } from '../../../trigger/ingest-hevy'
import { fetchAllRouvyActivities } from '../../../trigger/ingest-rouvy'
import { runIngestOura } from '../../../trigger/ingest-oura'
import { runIngestWhoop } from '../../../trigger/ingest-whoop'
import { clearOuraUnauthorizedEndpointCache } from '../../../server/utils/oura'

const mocks = vi.hoisted(() => ({
  statusWrites: [] as Array<Record<string, unknown>>,
  integration: {} as Record<string, unknown>,
  workoutUpsert: vi.fn(),
  repositoryUpsert: vi.fn(),
  whoopWorkouts: vi.fn(),
  rouvyActivities: vi.fn(),
  hevyWorkouts: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findUnique: async () => mocks.integration,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        mocks.statusWrites.push(data)
        return mocks.integration
      }
    },
    workout: { findUnique: async () => ({ id: 'w-1' }), upsert: mocks.workoutUpsert },
    workoutExercise: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (run: any) =>
      run({
        $queryRaw: vi.fn(),
        workout: { findUnique: async () => ({ id: 'w-1' }), upsert: mocks.workoutUpsert },
        workoutExercise: { deleteMany: vi.fn() }
      })
    )
  }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: mocks.repositoryUpsert,
    markAnalysisOutdatedIfRemeasured: vi.fn(),
    releasePlanOfMovedImport: vi.fn()
  }
}))
vi.mock('../../../server/utils/normalize-tss', () => ({
  normalizeTSS: async () => ({ tss: null })
}))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn(),
  calculateWorkoutStress: vi.fn()
}))
vi.mock('../../../server/utils/whoop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/whoop')>()),
  fetchWhoopWorkouts: mocks.whoopWorkouts
}))
vi.mock('../../../server/utils/rouvy', () => ({
  fetchRouvyActivities: mocks.rouvyActivities,
  normalizeRouvyActivity: vi.fn()
}))
vi.mock('../../../server/utils/hevy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/hevy')>()),
  fetchHevyWorkouts: mocks.hevyWorkouts
}))

const payload = { userId: 'user-1', startDate: '2026-12-01', endDate: '2026-12-20' }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.statusWrites.length = 0
  mocks.integration = {
    id: 'integration-1',
    userId: 'user-1',
    accessToken: 'token',
    ingestWorkouts: true,
    settings: { ingestWellness: false }
  }
  mocks.repositoryUpsert.mockResolvedValue({ record: { id: 'w-1' } })
})

describe('ingest-whoop', () => {
  const workout = {
    id: 'whoop-1',
    sport_id: 0,
    start: '2026-12-10T08:00:00Z',
    end: '2026-12-10T09:00:00Z',
    score_state: 'SCORED',
    score: { average_heart_rate: 120, max_heart_rate: 150 }
  }

  it('saves the workouts it got and reports the missing pages', async () => {
    const error = new Error('Whoop API error: 429')
    mocks.whoopWorkouts.mockResolvedValue({ workouts: [workout], error })

    await expect(runIngestWhoop(payload)).rejects.toBe(error)

    expect(mocks.repositoryUpsert).toHaveBeenCalledTimes(1)
    expect(mocks.statusWrites.at(-1)).toEqual({
      syncStatus: 'FAILED',
      errorMessage: 'Whoop API error: 429'
    })
  })

  it('fails when the only thing to import is denied', async () => {
    mocks.whoopWorkouts.mockResolvedValue({ workouts: [], denied: true })

    await expect(runIngestWhoop(payload)).resolves.toMatchObject({ success: false })
    expect(mocks.statusWrites.at(-1)).toMatchObject({ syncStatus: 'FAILED' })
  })
})

describe('ingest-oura', () => {
  const respond = (open: string[]) =>
    vi.stubGlobal('fetch', async (url: string) =>
      open.some((endpoint) => url.includes(`/${endpoint}?`))
        ? new Response('{"data":[]}')
        : new Response('', { status: 403 })
    )

  it('fails when Oura denies everything, but not when it denies one part', async () => {
    mocks.integration.settings = {}

    respond([])
    await expect(runIngestOura(payload)).resolves.toMatchObject({ success: false })
    expect(mocks.statusWrites.at(-1)).toMatchObject({ syncStatus: 'FAILED' })

    respond(['daily_sleep', 'sleep', 'daily_activity', 'daily_readiness'])
    await expect(runIngestOura(payload)).resolves.toMatchObject({ success: true })
    vi.unstubAllGlobals()
  })

  it('backfills the same collections as a single-day sync', async () => {
    mocks.integration.settings = {}
    clearOuraUnauthorizedEndpointCache()
    const requested = new Set<string>()
    vi.stubGlobal('fetch', async (url: string) => {
      requested.add(new URL(url).pathname.split('/').at(-1)!)
      return new Response('{"data":[]}')
    })

    await runIngestOura(payload)

    expect([...requested]).toEqual(
      expect.arrayContaining(['daily_spo2', 'daily_stress', 'vo2_max'])
    )
    vi.unstubAllGlobals()
  })
})

describe('fetchAllRouvyActivities', () => {
  const page = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({ activityId: `a${from + i}` }))
  const fetchAll = () => fetchAllRouvyActivities({} as never, '2026-01-01', '2026-12-20')

  it('fetches the pages after the first one', async () => {
    mocks.rouvyActivities.mockImplementation(async (_i, _from, _to, _limit, offset) =>
      page(offset, offset === 0 ? 100 : 20)
    )

    await expect(fetchAll()).resolves.toHaveLength(120)
  })

  it('stops when the same page comes back', async () => {
    mocks.rouvyActivities.mockResolvedValue(page(0, 100))

    await expect(fetchAll()).resolves.toHaveLength(100)
    expect(mocks.rouvyActivities).toHaveBeenCalledTimes(2)
  })
})

describe('ingest-hevy', () => {
  it('does not store the lifted weight as energy when it updates a workout', async () => {
    mocks.hevyWorkouts.mockResolvedValue({
      workouts: [
        {
          id: 'hevy-1',
          title: 'Legs',
          start_time: '2026-12-10T08:00:00Z',
          end_time: '2026-12-10T09:00:00Z',
          exercises: []
        }
      ]
    })
    mocks.workoutUpsert.mockResolvedValue({
      id: 'w-1',
      date: new Date('2026-12-10T08:00:00Z'),
      tss: 40
    })

    await (ingestHevyTask as unknown as { run: (p: typeof payload) => Promise<unknown> }).run(
      payload
    )

    expect(mocks.workoutUpsert.mock.calls[0]![0].update.kilojoules).toBeNull()
  })
})

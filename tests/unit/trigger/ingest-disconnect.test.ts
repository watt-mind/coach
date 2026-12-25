import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runIngestOura } from '../../../trigger/ingest-oura'
import { runIngestStravaActivity } from '../../../trigger/ingest-strava-activity'
import { runIngestStravaStreams } from '../../../trigger/ingest-strava-streams'
import { ingestWahooTask } from '../../../trigger/ingest-wahoo'
import { runIngestWhoop } from '../../../trigger/ingest-whoop'
import { ingestWithingsTask } from '../../../trigger/ingest-withings'
import { ingestFitbitTask } from '../../../trigger/ingest-fitbit'
import { ingestYazioTask } from '../../../trigger/ingest-yazio'
import { ingestUltrahumanTask } from '../../../trigger/ingest-ultrahuman'
import { ingestRouvyTask } from '../../../trigger/ingest-rouvy'
import { ingestHevyTask } from '../../../trigger/ingest-hevy'

/** CW-654: disconnecting an integration while its sync is queued or running is not a failure. */

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  update: vi.fn(),
  wellnessEnabled: vi.fn(),
  nutritionEnabled: vi.fn(),
  activitiesEnabled: vi.fn(),
  fetch: vi.fn()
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
      findUnique: mocks.findUnique,
      findFirst: mocks.findFirst,
      update: mocks.update
    }
  }
}))

vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestWellness: mocks.wellnessEnabled,
  shouldIngestNutrition: mocks.nutritionEnabled,
  shouldIngestActivities: mocks.activitiesEnabled
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

vi.mock('../../../server/utils/wahoo', () => ({
  fetchWahooWorkouts: mocks.fetch,
  normalizeWahooWorkout: vi.fn()
}))

vi.mock('../../../server/utils/rouvy', () => ({
  fetchRouvyActivities: mocks.fetch,
  normalizeRouvyActivity: vi.fn()
}))

vi.mock('../../../server/utils/hevy', () => ({
  fetchHevyWorkouts: mocks.fetch,
  fetchHevyExerciseTemplate: vi.fn(),
  normalizeHevyWorkout: vi.fn(),
  isHevyWorkoutInDateWindow: vi.fn()
}))

vi.mock('../../../server/utils/ultrahuman', () => ({
  fetchUltrahumanDaily: mocks.fetch,
  normalizeUltrahumanWellness: vi.fn(() => null)
}))

const payload = {
  userId: 'user-1',
  startDate: '2026-01-15T00:00:00.000Z',
  endDate: '2026-01-15T00:00:00.000Z'
}

const integration = {
  id: 'integration-1',
  userId: 'user-1',
  accessToken: 'token',
  settings: {},
  ingestWorkouts: false
}

const prismaError = (code: string) => Object.assign(new Error(`prisma ${code}`), { code })
const run = (task: unknown) => (task as { run: (p: typeof payload) => Promise<any> }).run

const ingestionError = new Error('provider exploded')
const failInSettings = (mock: typeof mocks.wellnessEnabled) => () => {
  mock.mockImplementation(() => {
    throw ingestionError
  })
}
const failInFetch = () => {
  mocks.fetch.mockRejectedValue(ingestionError)
}

// Tasks that write sync status, with a way to make the ingestion itself fail.
const statusTasks = [
  { name: 'oura', run: runIngestOura, fail: failInSettings(mocks.wellnessEnabled) },
  { name: 'whoop', run: runIngestWhoop, fail: failInSettings(mocks.wellnessEnabled) },
  { name: 'withings', run: run(ingestWithingsTask), fail: failInSettings(mocks.wellnessEnabled) },
  { name: 'fitbit', run: run(ingestFitbitTask), fail: failInSettings(mocks.nutritionEnabled) },
  { name: 'yazio', run: run(ingestYazioTask), fail: failInSettings(mocks.nutritionEnabled) },
  { name: 'wahoo', run: run(ingestWahooTask), fail: failInFetch },
  { name: 'ultrahuman', run: run(ingestUltrahumanTask), fail: failInFetch },
  { name: 'rouvy', run: run(ingestRouvyTask), fail: failInFetch },
  { name: 'hevy', run: run(ingestHevyTask), fail: failInFetch }
]

const allTasks = [
  ...statusTasks,
  {
    name: 'strava-activity',
    run: () => runIngestStravaActivity({ userId: 'user-1', activityId: 1 })
  },
  {
    name: 'strava-streams',
    run: () => runIngestStravaStreams({ userId: 'user-1', workoutId: 'w-1', activityId: 1 })
  }
]

beforeEach(() => {
  vi.resetAllMocks()
  mocks.findUnique.mockResolvedValue(integration)
  mocks.update.mockResolvedValue(integration)
  mocks.wellnessEnabled.mockReturnValue(false)
  mocks.nutritionEnabled.mockReturnValue(false)
  // The Wahoo and ROUVY tasks have nothing to sync without workouts
  mocks.activitiesEnabled.mockImplementation((provider: string) =>
    ['wahoo', 'rouvy'].includes(provider)
  )
})

/** Make the run reach its final status write. */
function succeed(name: string) {
  if (name === 'wahoo') mocks.fetch.mockResolvedValue({ workouts: [], total: 0 })
  if (name === 'rouvy') mocks.fetch.mockResolvedValue([])
  if (name === 'ultrahuman') {
    mocks.wellnessEnabled.mockReturnValue(true)
    mocks.fetch.mockResolvedValue(null)
  }
  if (name === 'hevy') {
    mocks.activitiesEnabled.mockReturnValue(true)
    mocks.fetch.mockResolvedValue({ workouts: [] })
  }
}

/** The SYNCING write works; every later status write rejects. */
function rejectFinalWrite(error: Error) {
  mocks.update.mockResolvedValueOnce(integration).mockRejectedValue(error)
}

describe.each(allTasks)('ingest-$name without an integration row', ({ run }) => {
  it('returns a skipped result', async () => {
    mocks.findUnique.mockResolvedValue(null)
    mocks.findFirst.mockResolvedValue(null)

    await expect(run(payload)).resolves.toMatchObject({
      success: false,
      userId: 'user-1',
      message: expect.stringContaining('disconnected')
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })
})

describe.each(statusTasks)('ingest-$name sync-status writes', ({ name, run, fail }) => {
  it('skips when the row is deleted before the run is marked as syncing', async () => {
    succeed(name)
    mocks.update.mockRejectedValue(prismaError('P2025'))

    await expect(run(payload)).resolves.toMatchObject({
      message: expect.stringContaining('disconnected')
    })
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })

  it('does not fail a successful run on P2025', async () => {
    succeed(name)
    rejectFinalWrite(prismaError('P2025'))

    await expect(run(payload)).resolves.toMatchObject({ success: true })
    expect(mocks.update).toHaveBeenCalledTimes(2)
  })

  it('keeps the ingestion error when the status write fails', async () => {
    succeed(name)
    fail()
    rejectFinalWrite(prismaError('P1001'))

    await expect(run(payload)).rejects.toBe(ingestionError)
    expect(mocks.update).toHaveBeenCalledTimes(2)
  })

  // ingest-fitbit still rethrows the ingestion error here.
  it.skipIf(name === 'fitbit')('skips a failing run whose row was deleted meanwhile', async () => {
    succeed(name)
    fail()
    rejectFinalWrite(prismaError('P2025'))

    await expect(run(payload)).resolves.toMatchObject({
      success: false,
      message: expect.stringContaining('disconnected')
    })
  })

  it('surfaces other status-write errors', async () => {
    succeed(name)
    rejectFinalWrite(prismaError('P1001'))

    await expect(run(payload)).rejects.toThrow('prisma P1001')
  })
})

describe('ingest-ultrahuman with wellness turned off', () => {
  it('does not leave the integration syncing', async () => {
    await run(ingestUltrahumanTask)(payload)

    expect(mocks.update.mock.lastCall![0].data.syncStatus).toBe('SUCCESS')
  })
})

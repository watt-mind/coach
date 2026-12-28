import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * CW-410 — the Intervals.icu ingestion task must survive the user disconnecting
 * the integration while a sync is in flight (or queued for retry).
 *
 * Two Sentry issues (COACH-WATTS-WEB-1A / -19) were the same event: attempt 1
 * got past the `findUnique`, ran the sync, then blew up in the `finally` block
 * with a Prisma `P2025` (masking the real error); the retry re-fetched, found
 * nothing, and threw a plain `Error` on every remaining attempt.
 */

const {
  integrationFindUnique,
  integrationUpdate,
  settingsRows,
  syncPlannedWorkouts,
  syncActivities,
  syncWellness,
  syncProfile,
  calculateFuelingPlanForDate,
  getUserTimezone,
  shouldIngestWellness,
  isNutritionTrackingEnabled,
  yieldTaskHeartbeat,
  registerTaskHandler,
  loggerError,
  plannedFindMany,
  refreshStoredFuelingPlans,
  refreshFuelingAfterImport,
  getCurrentTaskExecution,
  dispatchTaskAndWait
} = vi.hoisted(() => ({
  getCurrentTaskExecution: vi.fn(),
  dispatchTaskAndWait: vi.fn(async () => ({ ok: true })),
  integrationFindUnique: vi.fn(),
  integrationUpdate: vi.fn(),
  settingsRows: vi.fn(),
  syncPlannedWorkouts: vi.fn(),
  syncActivities: vi.fn(),
  syncWellness: vi.fn(),
  syncProfile: vi.fn(),
  calculateFuelingPlanForDate: vi.fn(),
  getUserTimezone: vi.fn(),
  shouldIngestWellness: vi.fn(),
  isNutritionTrackingEnabled: vi.fn(),
  yieldTaskHeartbeat: vi.fn(),
  registerTaskHandler: vi.fn(),
  loggerError: vi.fn(),
  plannedFindMany: vi.fn(async (): Promise<any[]> => []),
  refreshStoredFuelingPlans: vi.fn(),
  refreshFuelingAfterImport: vi.fn((_userId: string, _action: string, runImport: () => unknown) =>
    runImport()
  )
}))

vi.mock('../../../trigger/init', () => ({}))

vi.mock('../../../trigger/queues', () => ({
  userIngestionQueue: { name: 'user-ingestion' }
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  task: vi.fn().mockImplementation((config: any) => ({ id: config.id, run: config.run })),
  logger: { log: vi.fn(), warn: vi.fn(), error: loggerError }
}))

vi.mock('../../../server/utils/db', () => {
  const integration = { findUnique: integrationFindUnique, update: integrationUpdate }
  return {
    prisma: {
      plannedWorkout: { findMany: plannedFindMany },
      event: { findMany: vi.fn(async () => []) },
      integration,
      $transaction: (run: any) => run({ $queryRaw: settingsRows, integration })
    }
  }
})

vi.mock('../../../server/utils/services/intervalsService', () => ({
  IntervalsService: {
    syncPlannedWorkouts,
    syncActivities,
    syncWellness,
    syncProfile
  }
}))

vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate }
}))

vi.mock('../../../server/utils/date', () => ({
  getUserTimezone,
  formatDateUTC: (date: Date) => date.toISOString().slice(0, 10),
  getEndOfDayUTC: vi.fn(() => new Date('2026-01-31T23:59:59.000Z')),
  getUserLocalDate: vi.fn(() => new Date('2026-01-15T00:00:00.000Z'))
}))

vi.mock('../../../server/utils/integration-settings', () => ({ shouldIngestWellness }))

vi.mock('../../../server/utils/nutrition/feature', () => ({ isNutritionTrackingEnabled }))

vi.mock('../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans,
  refreshFuelingAfterImport
}))

vi.mock('../../../server/utils/task-runtime', () => ({ yieldTaskHeartbeat }))

vi.mock('../../../server/utils/task-registry', () => ({
  registerTaskHandler,
  getCurrentTaskExecution
}))

vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTaskAndWait }))

const PAYLOAD = {
  userId: 'user-1',
  startDate: '2026-01-01T00:00:00.000Z',
  endDate: '2026-01-31T00:00:00.000Z'
}

const INTEGRATION = { id: 'integration-1', settings: {} }

/** Prisma's "record required but not found" — what a deleted row raises. */
function recordNotFoundError() {
  return Object.assign(
    new Error(
      'An operation failed because it depends on one or more records that were required but not found.'
    ),
    { code: 'P2025' }
  )
}

async function importTask() {
  return await import('../../../trigger/ingest-intervals')
}

describe('runIngestIntervals — integration disconnected mid-sync (CW-410)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()

    integrationFindUnique.mockResolvedValue(INTEGRATION)
    settingsRows.mockResolvedValue([{ settings: {} }])
    integrationUpdate.mockResolvedValue(INTEGRATION)
    syncPlannedWorkouts.mockResolvedValue({ plannedWorkouts: 1, events: 2, notes: 3 })
    syncActivities.mockResolvedValue(4)
    syncWellness.mockResolvedValue(5)
    getUserTimezone.mockResolvedValue('Europe/Budapest')
    shouldIngestWellness.mockReturnValue(false)
    isNutritionTrackingEnabled.mockResolvedValue(false)
    yieldTaskHeartbeat.mockResolvedValue(undefined)
  })

  it.each([
    ['sent before an import that the athlete starts', { manualSync: true }, 1, 1],
    ['left alone when the import is repeated', { manualSync: true }, 2, 0],
    ['left to a sync of all providers', { manualSync: true, partOfSyncAll: true }, 1, 0],
    ['left alone by an automatic import', {}, 1, 0]
  ])('has the waiting changes %s', async (_name, payload, attemptNumber, runs) => {
    getCurrentTaskExecution.mockReturnValue({ attemptNumber })
    const { runIngestIntervals } = await importTask()
    await runIngestIntervals({ ...PAYLOAD, ...payload })

    expect(dispatchTaskAndWait).toHaveBeenCalledTimes(runs)
    if (runs) {
      expect(dispatchTaskAndWait).toHaveBeenCalledWith('process-sync-queue', {
        retryUserId: 'user-1'
      })
      expect(dispatchTaskAndWait.mock.invocationCallOrder[0]).toBeLessThan(
        syncPlannedWorkouts.mock.invocationCallOrder[0]!
      )
    }
  })

  it('exits cleanly without throwing when the integration no longer exists', async () => {
    integrationFindUnique.mockResolvedValue(null)

    const { runIngestIntervals } = await importTask()

    const result = await runIngestIntervals(PAYLOAD)

    expect(result).toMatchObject({
      success: false,
      counts: {},
      userId: PAYLOAD.userId
    })
    expect(result.message).toMatch(/not found/i)
    // Nothing was attempted against the missing row, and nothing was synced —
    // so nothing can throw and trigger the retry storm.
    expect(integrationUpdate).not.toHaveBeenCalled()
    expect(syncPlannedWorkouts).not.toHaveBeenCalled()
    expect(syncActivities).not.toHaveBeenCalled()
  })

  it('does not throw when the row is deleted between the fetch and the finally update', async () => {
    // The initial SYNCING write lands; the finalizing write finds the row gone.
    integrationUpdate
      .mockResolvedValueOnce(INTEGRATION) // SYNCING
      .mockResolvedValueOnce(INTEGRATION) // the history to bring in
      .mockRejectedValueOnce(recordNotFoundError())

    const { runIngestIntervals } = await importTask()

    const result = await runIngestIntervals(PAYLOAD)

    expect(result).toMatchObject({
      success: true,
      counts: { workouts: 4, plannedWorkouts: 1, events: 2 }
    })
    expect(integrationUpdate).toHaveBeenCalledTimes(3)
  })

  it('notes a long range until a run has brought it in', async () => {
    syncActivities.mockRejectedValueOnce(new Error('Intervals.icu API returned 502'))
    const { runIngestIntervals } = await importTask()

    await expect(runIngestIntervals(PAYLOAD)).rejects.toThrow()
    const noted = { historySyncStart: PAYLOAD.startDate, historySyncTries: 1 }
    expect(integrationUpdate.mock.calls[0]![0].data.settings).toEqual(noted)

    settingsRows.mockResolvedValue([{ settings: noted }])
    integrationUpdate.mockClear()
    await runIngestIntervals(PAYLOAD)
    const saved = integrationUpdate.mock.calls.map(([args]) => args.data.settings).filter(Boolean)
    expect(saved.at(-1)).toEqual({})
  })

  it('skips instead of failing when the row was deleted during a failing run', async () => {
    syncActivities.mockRejectedValue(new Error('Intervals.icu API returned 502'))
    integrationUpdate
      .mockResolvedValueOnce(INTEGRATION) // SYNCING
      .mockResolvedValueOnce(INTEGRATION) // the history to bring in
      .mockRejectedValueOnce(recordNotFoundError())

    const { runIngestIntervals } = await importTask()

    await expect(runIngestIntervals(PAYLOAD)).resolves.toMatchObject({
      success: false,
      message: expect.stringContaining('disconnected')
    })
  })

  it('skips the sync when the row is deleted before the SYNCING status write', async () => {
    settingsRows.mockResolvedValue([]) // the row to lock is gone
    integrationUpdate.mockRejectedValueOnce(recordNotFoundError())

    const { runIngestIntervals } = await importTask()

    const result = await runIngestIntervals(PAYLOAD)

    expect(result).toMatchObject({ success: false, counts: {} })
    expect(syncPlannedWorkouts).not.toHaveBeenCalled()
    expect(syncActivities).not.toHaveBeenCalled()
  })

  it('still surfaces a non-P2025 failure of the finalizing write when the sync succeeded', async () => {
    const dbDown = new Error('connection terminated unexpectedly')
    integrationUpdate.mockResolvedValueOnce(INTEGRATION).mockRejectedValueOnce(dbDown)

    const { runIngestIntervals } = await importTask()

    await expect(runIngestIntervals(PAYLOAD)).rejects.toThrow('connection terminated unexpectedly')
  })

  it('logs but does not mask the ingestion error when the finalizing write fails for another reason', async () => {
    const realError = new Error('Intervals.icu API returned 502')
    syncActivities.mockRejectedValue(realError)
    integrationUpdate
      .mockResolvedValueOnce(INTEGRATION) // SYNCING
      .mockResolvedValueOnce(INTEGRATION) // the history to bring in
      .mockRejectedValueOnce(new Error('connection terminated unexpectedly'))

    const { runIngestIntervals } = await importTask()

    await expect(runIngestIntervals(PAYLOAD)).rejects.toThrow('Intervals.icu API returned 502')
    expect(loggerError).toHaveBeenCalled()
  })

  it('refreshes the later days whose planned workouts changed (CW-1271)', async () => {
    isNutritionTrackingEnabled.mockResolvedValue(true)
    const row = (id: string, day: string, durationSec = 3600) => ({
      id,
      date: new Date(`2026-01-${day}T00:00:00Z`),
      durationSec
    })
    plannedFindMany
      .mockResolvedValueOnce([row('same', '16'), row('moved', '17'), row('gone', '18')])
      .mockResolvedValueOnce([row('same', '16'), row('moved', '19'), row('new', '20')])
    integrationUpdate.mockResolvedValue(INTEGRATION)

    const { runIngestIntervals } = await importTask()
    await runIngestIntervals(PAYLOAD)

    // The import of completed workouts refreshes their days (CW-1391)
    expect(refreshFuelingAfterImport).toHaveBeenCalledWith(
      PAYLOAD.userId,
      'IngestIntervals',
      expect.any(Function),
      // Today is calculated once, at the end
      { calculatedLater: new Date('2026-01-15T00:00:00Z') }
    )
    expect(refreshStoredFuelingPlans.mock.calls[0]![3]).toEqual({
      alreadyCalculated: new Date('2026-01-15T00:00:00Z')
    })
    expect(calculateFuelingPlanForDate).toHaveBeenCalledTimes(1)
    const [, dates] = refreshStoredFuelingPlans.mock.calls[0]!
    expect([...new Set(dates.map((d: Date) => d.getUTCDate()))].sort()).toEqual([17, 18, 19, 20])
  })

  it.each([false, true])(
    'refreshes the day it started on too when it ends after midnight (failing: %s)',
    async (isFailing) => {
      isNutritionTrackingEnabled.mockResolvedValue(true)
      const { getUserLocalDate } = await import('../../../server/utils/date')
      syncActivities.mockImplementationOnce(async () => {
        vi.mocked(getUserLocalDate).mockReturnValue(new Date('2026-01-16T00:00:00.000Z'))
        if (isFailing) throw new Error('Intervals.icu is down')
        return 1
      })

      const { runIngestIntervals } = await importTask()
      await runIngestIntervals(PAYLOAD).catch(() => {})
      vi.mocked(getUserLocalDate).mockReturnValue(new Date('2026-01-15T00:00:00.000Z'))

      expect(refreshStoredFuelingPlans).toHaveBeenCalledExactlyOnceWith(
        'user-1',
        [new Date('2026-01-15T00:00:00Z')],
        'IngestIntervals',
        expect.objectContaining({ includePast: true })
      )
      expect(calculateFuelingPlanForDate).toHaveBeenCalledExactlyOnceWith(
        'user-1',
        new Date('2026-01-16T00:00:00Z'),
        { persist: true }
      )
    }
  )

  it('refreshes them also when a later step of the sync fails', async () => {
    isNutritionTrackingEnabled.mockResolvedValue(true)
    const row = (durationSec: number) => ({
      id: 'ride',
      date: new Date('2026-01-16T00:00:00Z'),
      durationSec
    })
    plannedFindMany.mockResolvedValueOnce([row(3600)]).mockResolvedValueOnce([row(7200)])
    integrationUpdate.mockResolvedValue(INTEGRATION)
    syncActivities.mockRejectedValue(new Error('Intervals.icu is down'))

    const { runIngestIntervals } = await importTask()
    await expect(runIngestIntervals(PAYLOAD)).rejects.toThrow('Intervals.icu is down')

    expect(refreshStoredFuelingPlans.mock.calls[0]![1]).toContainEqual(row(3600).date)
    // Today too: the next attempt sees no change any more
    expect(calculateFuelingPlanForDate).toHaveBeenCalledTimes(1)
  })
})

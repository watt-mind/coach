import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatchTask, dispatchTaskAndWait } from '../../../server/utils/task-dispatcher'
import { ingestAllTask } from '../../../trigger/ingest-all'
import { enqueueAutomaticWorkoutAnalysesForUser } from '../../../server/utils/workout-analysis-enqueue'
import { getCurrentTaskExecution } from '../../../server/utils/task-registry'
import { getUserAiSettings } from '../../../server/utils/ai-user-settings'

const h = vi.hoisted(() => ({
  integrations: vi.fn(),
  deduplicate: vi.fn(),
  findRecommendation: vi.fn(),
  recentWorkouts: vi.fn(),
  nutrition: vi.fn(),
  report: {
    findFirst: vi.fn(async () => null),
    create: vi.fn(async () => ({ id: 'report-1' })),
    update: vi.fn()
  }
}))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
  task: (config: any) => config
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/task-registry', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCurrentTaskExecution: vi.fn()
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: { findMany: h.integrations },
    report: h.report,
    auditLog: { createMany: vi.fn() },
    user: { findUnique: vi.fn(async () => ({ timezone: 'Pacific/Auckland' })) }
  }
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: h.nutrition }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { count: h.recentWorkouts }
}))
vi.mock('../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: h.deduplicate
}))
vi.mock('../../../server/utils/workout-analysis-enqueue', () => ({
  enqueueAutomaticWorkoutAnalysesForUser: vi.fn()
}))
vi.mock('../../../server/utils/ai-consent', () => ({ userAllowsAutomaticAi: async () => true }))
vi.mock('../../../server/utils/ai-user-settings', () => ({ getUserAiSettings: vi.fn() }))
vi.mock('../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))
vi.mock('../../../server/utils/recommendation-inputs', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findTodaysRecommendationRun: h.findRecommendation
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  dispatchTaskAndWait: vi.fn(),
  isTaskRunningForUser: vi.fn()
}))

const run = (endDate = '2026-03-10T00:00:00.000Z') =>
  (ingestAllTask as any).run({
    userId: 'user-1',
    startDate: '2026-03-01T00:00:00.000Z',
    endDate
  })

describe('ingest-all', () => {
  const outputs: Record<string, any> = {}

  beforeEach(() => {
    vi.clearAllMocks()
    h.recentWorkouts.mockResolvedValue(1)
    h.integrations.mockResolvedValue([
      { provider: 'oura', lastSyncAt: null },
      { provider: 'polar', lastSyncAt: null }
    ])
    h.findRecommendation.mockResolvedValue({ inputs: 'new', lastRunId: null, isCurrent: false })
    outputs['ingest-oura'] = { success: true, counts: {} }
    outputs['ingest-polar'] = { success: true, counts: {} }
    vi.mocked(dispatchTaskAndWait).mockImplementation(async (taskId: string) => ({
      ok: true,
      output: outputs[taskId] ?? {}
    }))
  })

  afterEach(() => vi.useRealTimers())

  it('succeeds when every provider was synced', async () => {
    expect(await run()).toMatchObject({ success: true, successCount: 2, failedCount: 0 })
  })

  it('counts a provider whose connection was revoked as failed', async () => {
    outputs['ingest-oura'] = {
      success: false,
      counts: {},
      message: 'Reconnect Oura',
      error: { code: 'INTEGRATION_AUTH_ERROR' }
    }

    const result = await run()

    expect(result).toMatchObject({ success: false, successCount: 1, failedCount: 1 })
    expect(result.results).toEqual([
      { provider: 'oura', status: 'failed', error: 'Reconnect Oura' },
      { provider: 'polar', status: 'success', data: outputs['ingest-polar'] }
    ])
    expect(h.deduplicate).toHaveBeenCalledTimes(1)
  })

  it('leaves the analysis scan to a pending deduplication', async () => {
    h.deduplicate.mockResolvedValueOnce(true)
    const before = Date.now()
    await run()
    // Only workouts that an earlier deduplication should have handled, in case it was killed.
    const [userId, options] = vi.mocked(enqueueAutomaticWorkoutAnalysesForUser).mock.calls[0]!
    expect(userId).toBe('user-1')
    expect(options!.createdBefore!.getTime()).toBeLessThan(before - 30 * 60 * 1000)

    h.deduplicate.mockResolvedValueOnce(false)
    await run()
    expect(enqueueAutomaticWorkoutAnalysesForUser).toHaveBeenLastCalledWith('user-1', undefined)
  })

  it('writes no profile when the new workouts are all older than its 30 days', async () => {
    outputs['ingest-oura'] = { success: true, counts: { workouts: 1 } }
    h.recentWorkouts.mockResolvedValue(0)

    await run()

    expect(h.report.create).not.toHaveBeenCalled()
  })

  it('queues the other days when one nutrition analysis cannot be started (CW-1540)', async () => {
    h.integrations.mockResolvedValue([{ provider: 'yazio', lastSyncAt: null }])
    vi.mocked(getUserAiSettings).mockResolvedValueOnce({ aiAutoAnalyzeNutrition: true } as any)
    h.nutrition.mockResolvedValue(['n-1', 'n-2'].map((id) => ({ id, date: new Date() })))
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('Redis is busy'))
    outputs['ingest-yazio'] = { success: true, counts: { nutrition: 2 } }

    await run()

    expect(vi.mocked(dispatchTask).mock.calls.map(([, payload]) => payload.nutritionId)).toEqual([
      'n-1',
      'n-2'
    ])
  })

  it('marks the profile report as failed when its job cannot be started', async () => {
    outputs['ingest-oura'] = { success: true, counts: { workouts: 1 } }
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('queue down'))

    expect(await run()).toMatchObject({ success: true })

    expect(h.report.update).toHaveBeenCalledWith({
      where: { id: 'report-1' },
      data: { status: 'FAILED' }
    })
  })

  it("keys the automatic recommendation by the athlete's calendar day", async () => {
    // 07:00 on 25 December in Auckland, still 24 December in UTC
    vi.useFakeTimers({ now: new Date('2026-12-24T18:00:00Z'), toFake: ['Date'] })
    vi.mocked(getUserAiSettings).mockResolvedValue({ aiAutoAnalyzeReadiness: true } as any)
    outputs['ingest-oura'] = { success: true, counts: { wellness: 1 } }

    await run()

    expect(dispatchTask).toHaveBeenCalledWith(
      'recommend-today-activity',
      expect.anything(),
      expect.objectContaining({ id: 'recommend-today-activity:user-1:2026-12-25:first' })
    )
  })

  it('pays for no second recommendation when the email job used the same data (CW-1346)', async () => {
    vi.mocked(getUserAiSettings).mockResolvedValue({ aiAutoAnalyzeReadiness: true } as any)
    outputs['ingest-oura'] = { success: true, counts: { wellness: 1 } }
    h.findRecommendation.mockResolvedValueOnce({ inputs: 'a', lastRunId: 'run', isCurrent: true })

    await run()

    expect(dispatchTask).not.toHaveBeenCalledWith(
      'recommend-today-activity',
      expect.anything(),
      expect.anything()
    )
  })
})

describe('ingest-all without new wellness data (CW-1349)', () => {
  it.each([
    ['renews a recommendation that was started today', 'run-1', 1],
    ['starts no first one', null, 0]
  ])('%s', async (_name, lastRunId, starts) => {
    vi.mocked(dispatchTask).mockClear()
    vi.mocked(getUserAiSettings).mockResolvedValue({ aiAutoAnalyzeReadiness: true } as any)
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: { success: true } } as any)
    h.integrations.mockResolvedValue([{ provider: 'oura', lastSyncAt: null }])
    h.findRecommendation.mockResolvedValue({ inputs: 'new', lastRunId, isCurrent: false })

    await run()

    const started = vi
      .mocked(dispatchTask)
      .mock.calls.filter(([id]) => id === 'recommend-today-activity')
    expect(started).toHaveLength(starts)
  })
})

describe('ingest-all date ranges', () => {
  const now = '2026-03-09T20:00:00.000Z' // March 10 in Auckland
  const ends = () =>
    Object.fromEntries(
      vi
        .mocked(dispatchTaskAndWait)
        .mock.calls.filter(([taskId]) => taskId !== 'process-sync-queue')
        .map(([taskId, payload]) => [taskId, (payload as any).endDate])
    )

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] })
    vi.mocked(dispatchTaskAndWait).mockReset()
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: { success: true } } as any)
    h.integrations.mockResolvedValue(
      ['intervals', 'strava', 'yazio', 'oura'].map((provider) => ({ provider, lastSyncAt: null }))
    )
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(['2026-04-09T00:00:00.000Z', '2026-03-10'])(
    'sends days ahead only to Intervals.icu for a sync up to %s',
    async (endDate) => {
      await run(endDate)

      expect(ends()).toEqual({
        'ingest-intervals': endDate,
        'ingest-strava': now,
        'ingest-yazio': '2026-03-10T00:00:00.000Z',
        'ingest-oura': '2026-03-11T00:00:00.000Z'
      })
    }
  )

  it('keeps a range in the past', async () => {
    await run('2026-02-10')

    expect(new Set(Object.values(ends()))).toEqual(new Set(['2026-02-10']))
  })
})

describe('ingest-all and the waiting Intervals.icu changes', () => {
  // The chat starts the same sync without this flag.
  it.each([true, undefined])('sends those of the athlete at once: %s', async (manualSync) => {
    vi.mocked(dispatchTaskAndWait).mockReset()
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: { success: true } } as any)
    h.integrations.mockResolvedValue([])
    await (ingestAllTask as any)
      .run({ userId: 'u1', startDate: '2026-02-01', endDate: '2026-02-10', manualSync })
      .catch(() => {})
    expect(dispatchTaskAndWait).toHaveBeenCalledWith('process-sync-queue', {
      retryUserId: 'u1'
    })
  })
})

it.each([
  [1, 1],
  [2, 0]
])('sends the waiting changes in attempt %i %i times (CW-1514)', async (attemptNumber, times) => {
  vi.mocked(dispatchTaskAndWait).mockReset()
  vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: {} } as any)
  vi.mocked(getCurrentTaskExecution).mockReturnValueOnce({ attemptNumber } as any)
  h.integrations.mockResolvedValue([])
  await run()
  expect(dispatchTaskAndWait).toHaveBeenCalledTimes(times)
})

describe('ingest-all with Strava switched off (CW-1222)', () => {
  it('leaves it out instead of reporting a failure', async () => {
    vi.stubEnv('NUXT_PUBLIC_STRAVA_ENABLED', 'false')
    vi.mocked(dispatchTaskAndWait).mockClear()
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: { success: true } } as any)
    h.integrations.mockResolvedValue([
      { provider: 'strava', lastSyncAt: null },
      { provider: 'oura', lastSyncAt: null }
    ])

    expect(await run()).toMatchObject({ success: true, successCount: 1, failedCount: 0 })
    expect(vi.mocked(dispatchTaskAndWait).mock.calls.map(([taskId]) => taskId)).not.toContain(
      'ingest-strava'
    )
    vi.unstubAllEnvs()
  })

  it('asks a provider whose first import never succeeded for its whole window', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-10T12:00:00.000Z'), toFake: ['Date'] })
    h.integrations.mockResolvedValue([
      { provider: 'intervals', initialSyncCompleted: false, syncStatus: 'FAILED' },
      { provider: 'whoop', lastSyncAt: new Date(), syncStatus: 'SUCCESS' }
    ])

    await run()

    const starts = Object.fromEntries(
      vi
        .mocked(dispatchTaskAndWait)
        .mock.calls.map(([taskId, payload]) => [taskId, (payload as any).startDate])
    )
    expect(starts['ingest-intervals']).toBe('2025-03-11T00:00:00.000Z')
    expect(starts['ingest-whoop']).toBe('2026-03-01T00:00:00.000Z')
  })
})

describe('ingest-all with an old Fitbit connection (CW-1448)', () => {
  it('leaves it out instead of reporting a failure', async () => {
    vi.mocked(dispatchTaskAndWait).mockClear()
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: { success: true } } as any)
    h.integrations.mockResolvedValue([
      { provider: 'fitbit', lastSyncAt: new Date() },
      { provider: 'oura', lastSyncAt: new Date() }
    ])

    expect(await run()).toMatchObject({ success: true, successCount: 1, failedCount: 0 })
    expect(vi.mocked(dispatchTaskAndWait).mock.calls.map(([taskId]) => taskId)).not.toContain(
      'ingest-fitbit'
    )
  })
})

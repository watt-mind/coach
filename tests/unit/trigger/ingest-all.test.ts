import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatchTaskAndWait } from '../../../server/utils/task-dispatcher'
import { ingestAllTask } from '../../../trigger/ingest-all'

const h = vi.hoisted(() => ({
  integrations: vi.fn(),
  deduplicate: vi.fn()
}))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
  task: (config: any) => config
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: { integration: { findMany: h.integrations } }
}))
vi.mock('../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: h.deduplicate
}))
vi.mock('../../../server/utils/workout-analysis-enqueue', () => ({
  enqueueAutomaticWorkoutAnalysesForUser: vi.fn()
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  dispatchTaskAndWait: vi.fn(),
  isTaskRunningForUser: vi.fn()
}))

const run = () =>
  (ingestAllTask as any).run({
    userId: 'user-1',
    startDate: '2026-03-01T00:00:00.000Z',
    endDate: '2026-03-10T00:00:00.000Z'
  })

describe('ingest-all', () => {
  const outputs: Record<string, any> = {}

  beforeEach(() => {
    vi.clearAllMocks()
    h.integrations.mockResolvedValue([
      { provider: 'oura', lastSyncAt: null },
      { provider: 'polar', lastSyncAt: null }
    ])
    outputs['ingest-oura'] = { success: true, counts: {} }
    outputs['ingest-polar'] = { success: true, counts: {} }
    vi.mocked(dispatchTaskAndWait).mockImplementation(async (taskId: string) => ({
      ok: true,
      output: outputs[taskId] ?? {}
    }))
  })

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
})

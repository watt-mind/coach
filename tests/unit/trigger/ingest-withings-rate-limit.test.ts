import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ingestWithingsTask } from '../../../trigger/ingest-withings'
import {
  WITHINGS_MAX_RATE_LIMIT_DEFERRALS,
  WITHINGS_RATE_LIMIT_ABANDONED_MESSAGE,
  WITHINGS_RATE_LIMIT_RECOVERY_DELAY_MS
} from '../../../server/utils/withings'

const mocks = vi.hoisted(() => ({
  dispatchTask: vi.fn(),
  writeSyncStatus: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))

vi.mock('@sentry/node', () => ({
  captureException: mocks.captureException,
  captureMessage: mocks.captureMessage
}))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findUnique: vi.fn(async () => ({ id: 'int-1', accessToken: 'token', settings: {} }))
    }
  }
}))

vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatchTask }))

vi.mock('../../../server/utils/integration-sync-status', () => ({
  integrationDisconnectedResult: vi.fn(),
  writeSyncStatus: mocks.writeSyncStatus
}))

vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestWellness: () => true,
  shouldIngestActivities: () => false
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const window = {
  userId: 'user-1',
  startDate: '2026-01-15T00:00:00.000Z',
  endDate: '2026-01-17T00:00:00.000Z'
}

const run = (deferralCount: number) => (ingestWithingsTask as any).run({ ...window, deferralCount })

describe('a rate limited Withings ingest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.writeSyncStatus.mockResolvedValue(true)
    mocks.dispatchTask.mockResolvedValue({ id: 'run-1' })
    vi.stubEnv('WITHINGS_MIN_REQUEST_INTERVAL_MS', '0')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 601 })))
    )
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('defers without reporting anything', async () => {
    await run(0)

    expect(mocks.dispatchTask).toHaveBeenCalledOnce()
    expect(mocks.captureMessage).not.toHaveBeenCalled()
    expect(mocks.captureException).not.toHaveBeenCalled()
  })

  it('schedules one last run for the same window hours later', async () => {
    await run(WITHINGS_MAX_RATE_LIMIT_DEFERRALS)

    const [, payload, options] = mocks.dispatchTask.mock.calls[0]!
    expect(payload).toEqual({ ...window, deferralCount: WITHINGS_MAX_RATE_LIMIT_DEFERRALS + 1 })
    expect(options.delay).toBeGreaterThanOrEqual(WITHINGS_RATE_LIMIT_RECOVERY_DELAY_MS)
    expect(mocks.captureMessage).not.toHaveBeenCalled()
  })

  it('still knows that a webhook asked for it (CW-1557)', async () => {
    await (ingestWithingsTask as any).run({ ...window, fromWebhook: true })

    expect(mocks.dispatchTask.mock.calls[0]![1]).toMatchObject({ fromWebhook: true })
  })

  it('reports the window once it is abandoned', async () => {
    await run(WITHINGS_MAX_RATE_LIMIT_DEFERRALS + 1)

    expect(mocks.dispatchTask).not.toHaveBeenCalled()
    expect(mocks.captureMessage).toHaveBeenCalledExactlyOnceWith(
      'Withings sync window abandoned after rate limiting',
      expect.objectContaining({ extra: expect.objectContaining(window) })
    )
  })

  it('reports a run that could not be rescheduled and says so', async () => {
    const failure = new Error('queue unavailable')
    mocks.dispatchTask.mockRejectedValue(failure)

    const result = await run(0)

    expect(mocks.captureException).toHaveBeenCalledExactlyOnceWith(failure, expect.anything())
    expect(result.error.deferred).toBe(false)
    expect(mocks.writeSyncStatus).toHaveBeenLastCalledWith('int-1', {
      syncStatus: 'RATE_LIMITED',
      errorMessage: WITHINGS_RATE_LIMIT_ABANDONED_MESSAGE
    })
  })
})

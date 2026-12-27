import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import { startImportAfterConnect } from '../../../../server/utils/deferred-provider-ingest'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'

vi.mock('../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn() }, integration: { updateMany: vi.fn() } }
}))
vi.mock('../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../server/utils/sync-range', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSyncEnd: () => new Date()
}))
vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  isTaskRunningForUser: vi.fn()
}))

const changeSettings = vi.hoisted(() => vi.fn())
vi.mock('../../../../server/utils/integration-settings-write', () => ({
  changeIntegrationSettings: changeSettings
}))

describe('startImportAfterConnect', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      healthConsentAcceptedAt: new Date()
    } as any)
  })

  it.each([
    ['intervals', 'ingest-intervals'],
    ['strava', 'ingest-strava'],
    ['wahoo', 'ingest-wahoo'],
    ['oura', 'ingest-oura'],
    ['yazio', 'ingest-yazio']
  ])('imports from %s without waiting for a click', async (provider, task) => {
    await startImportAfterConnect('user-1', provider)

    expect(changeSettings).toHaveBeenCalledWith('user-1', provider, expect.any(Function))
    expect(changeSettings.mock.calls[0]![2]({ ingestWellness: true })).toEqual({
      ingestWellness: true,
      connectedAt: expect.any(String)
    })
    expect(prisma.integration.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', provider },
      data: { syncStatus: 'SYNCING' }
    })
    expect(dispatchTask).toHaveBeenNthCalledWith(
      1,
      task,
      expect.objectContaining({ userId: 'user-1' }),
      expect.anything()
    )
    // Intervals.icu also has its profile detected
    expect(dispatchTask).toHaveBeenCalledTimes(provider === 'intervals' ? 2 : 1)
  })

  it('imports nothing before the health consent, or from Garmin, which sends its own', async () => {
    await startImportAfterConnect('user-1', 'garmin')
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ healthConsentAcceptedAt: null } as any)
    await startImportAfterConnect('user-1', 'strava')

    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('keeps the connection and shows a failed import when the job cannot be queued', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('queue down'))

    await expect(startImportAfterConnect('user-1', 'strava')).resolves.toBeUndefined()
    expect(prisma.integration.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ syncStatus: 'FAILED' }) })
    )
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  integration: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn()
  }
}))

const isTaskRunningMock = vi.hoisted(() => vi.fn())

vi.stubGlobal('prisma', prismaMock)

vi.mock('../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  isTaskRunningForUser: isTaskRunningMock,
  listActiveTaskRuns: async (task: string, user: string) => {
    const result = await isTaskRunningMock(task, user)
    return result ? [{ status: result === true ? 'QUEUED' : result }] : []
  }
}))

describe('integration-sync-guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.integration.updateMany.mockResolvedValue({})
  })

  it('clears stale SYNCING status when no ingest task is running', async () => {
    isTaskRunningMock.mockResolvedValue(false)

    const { resolveProviderSyncBlock } =
      await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveProviderSyncBlock('user-1', {
      id: 'integration-oura',
      provider: 'oura',
      syncStatus: 'SYNCING'
    })

    expect(result).toEqual({ blocked: false })
    expect(prismaMock.integration.updateMany).toHaveBeenCalledWith({
      where: { id: 'integration-oura', syncStatus: 'SYNCING' },
      data: {
        syncStatus: 'FAILED',
        errorMessage: 'Previous sync did not complete'
      }
    })
  })

  it('blocks provider sync when the ingest task is actively running', async () => {
    isTaskRunningMock.mockImplementation(async (taskId: string) => taskId === 'ingest-oura')

    const { resolveProviderSyncBlock } =
      await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveProviderSyncBlock('user-1', {
      id: 'integration-oura',
      provider: 'oura',
      syncStatus: 'SYNCING'
    })

    expect(result).toEqual({ blocked: true, provider: 'oura', reason: 'provider' })
    expect(prismaMock.integration.updateMany).not.toHaveBeenCalled()
  })

  it('clears stale integrations and allows sync-all when no tasks are running', async () => {
    isTaskRunningMock.mockResolvedValue(false)
    prismaMock.integration.findMany.mockResolvedValue([
      { id: 'integration-oura', provider: 'oura', syncStatus: 'SYNCING' }
    ])

    const { resolveSyncAllBlock } = await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveSyncAllBlock('user-1')

    expect(result).toEqual({ blocked: false })
    expect(prismaMock.integration.updateMany).toHaveBeenCalledTimes(1)
  })

  it('blocks sync-all when ingest-all is running', async () => {
    isTaskRunningMock.mockImplementation(async (taskId: string) => taskId === 'ingest-all')
    prismaMock.integration.findFirst.mockResolvedValue({ provider: 'oura' })

    const { resolveSyncAllBlock } = await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveSyncAllBlock('user-1')

    expect(result).toEqual({ blocked: true, provider: 'oura', reason: 'ingest-all' })
    expect(prismaMock.integration.updateMany).not.toHaveBeenCalled()
  })

  it('blocks sync-all when a provider ingest task is actively running', async () => {
    isTaskRunningMock.mockImplementation(async (taskId: string) => taskId === 'ingest-oura')
    prismaMock.integration.findMany.mockResolvedValue([
      { id: 'integration-oura', provider: 'oura', syncStatus: 'SYNCING' }
    ])

    const { resolveSyncAllBlock } = await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveSyncAllBlock('user-1')

    expect(result).toEqual({ blocked: true, provider: 'oura', reason: 'provider' })
  })

  it('fails closed and blocks provider sync when the run-status check errors (transient API failure)', async () => {
    isTaskRunningMock.mockRejectedValue(new Error('Trigger.dev API request failed'))

    const { resolveProviderSyncBlock } =
      await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveProviderSyncBlock('user-1', {
      id: 'integration-oura',
      provider: 'oura',
      syncStatus: 'SYNCING'
    })

    expect(result).toEqual({ blocked: true, provider: 'oura', reason: 'provider' })
    expect(prismaMock.integration.updateMany).not.toHaveBeenCalled()
  })

  it('fails closed and blocks sync-all when the ingest-all run-status check errors (transient API failure)', async () => {
    isTaskRunningMock.mockRejectedValue(new Error('Trigger.dev API request failed'))
    prismaMock.integration.findFirst.mockResolvedValue({ provider: 'oura' })

    const { resolveSyncAllBlock } = await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveSyncAllBlock('user-1')

    expect(result).toEqual({ blocked: true, provider: 'oura', reason: 'ingest-all' })
    expect(prismaMock.integration.updateMany).not.toHaveBeenCalled()
  })

  it('does not fail closed when the run-status check cleanly reports nothing running', async () => {
    isTaskRunningMock.mockResolvedValue(false)
    prismaMock.integration.findMany.mockResolvedValue([
      { id: 'integration-oura', provider: 'oura', syncStatus: 'SYNCING' }
    ])

    const { resolveSyncAllBlock } = await import('../../../../server/utils/integration-sync-guard')

    const result = await resolveSyncAllBlock('user-1')

    expect(result).toEqual({ blocked: false })
    expect(prismaMock.integration.updateMany).toHaveBeenCalledTimes(1)
  })

  it('formats sync-in-progress messages for batch and provider blocks', async () => {
    const { formatSyncInProgressMessage } =
      await import('../../../../server/utils/integration-sync-guard')

    expect(formatSyncInProgressMessage({ provider: 'all', reason: 'ingest-all' })).toContain(
      'all connected apps'
    )
    expect(formatSyncInProgressMessage({ provider: 'oura', reason: 'ingest-all' })).toContain(
      'oura'
    )
    expect(formatSyncInProgressMessage({ provider: 'oura', reason: 'provider' })).toContain(
      'Sync All will be available'
    )
  })
})

it('blocks a queued provider before worker startup and permits a lost job to be retried', async () => {
  const { resolveProviderSyncBlock } =
    await import('../../../../server/utils/integration-sync-guard')
  const provider = { id: 'l', provider: 'liftosaur', syncStatus: 'SUCCESS' }
  isTaskRunningMock.mockImplementation(async (task) => task === 'ingest-liftosaur')
  expect((await resolveProviderSyncBlock('u', provider)).blocked).toBe(true)
  isTaskRunningMock.mockResolvedValue(false)
  expect((await resolveProviderSyncBlock('u', provider)).blocked).toBe(false)
})

it('lets manual and batch sync proceed past delayed work unless the provider is syncing', async () => {
  const { resolveProviderSyncBlock, resolveSyncAllBlock } =
    await import('../../../../server/utils/integration-sync-guard')
  const provider = { id: 'w', provider: 'withings', syncStatus: 'RATE_LIMITED' }
  prismaMock.integration.findMany.mockResolvedValue([provider])
  isTaskRunningMock.mockImplementation(async (task) =>
    task === 'ingest-withings' ? 'DELAYED' : false
  )
  expect((await resolveProviderSyncBlock('u', provider)).blocked).toBe(false)
  expect((await resolveSyncAllBlock('u')).blocked).toBe(false)
  provider.syncStatus = 'SYNCING'
  expect((await resolveProviderSyncBlock('u', provider)).blocked).toBe(true)
  expect((await resolveSyncAllBlock('u')).blocked).toBe(true)
})

it.each(['WAITING', 'DEQUEUED', 'REATTEMPTING', 'FROZEN'])(
  'blocks manual and batch sync while a job is %s',
  async (status) => {
    const { resolveProviderSyncBlock, resolveSyncAllBlock } =
      await import('../../../../server/utils/integration-sync-guard')
    prismaMock.integration.updateMany.mockClear()
    const provider = { id: 'w', provider: 'withings', syncStatus: 'SYNCING' }
    prismaMock.integration.findMany.mockResolvedValue([provider])
    isTaskRunningMock.mockImplementation(async (task) =>
      task === 'ingest-withings' ? status : false
    )
    expect((await resolveProviderSyncBlock('u', provider)).blocked).toBe(true)
    expect((await resolveSyncAllBlock('u')).blocked).toBe(true)
    expect(prismaMock.integration.updateMany).not.toHaveBeenCalled()
    isTaskRunningMock.mockImplementation(async (task) => (task === 'ingest-all' ? status : false))
    expect((await resolveSyncAllBlock('u')).blocked).toBe(true)
  }
)

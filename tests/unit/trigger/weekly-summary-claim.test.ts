import { beforeEach, expect, it, vi } from 'vitest'
import { weeklySummaryCron } from '../../../trigger/weekly-summary'

const mocks = vi.hoisted(() => ({
  users: vi.fn(),
  entries: vi.fn(),
  started: vi.fn(),
  reports: vi.fn(),
  createReport: vi.fn(),
  deleteReports: vi.fn(),
  dispatch: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask: mocks.dispatch,
  findActiveRunTags: async () => new Set()
}))
vi.mock('../../../server/utils/quotas/engine', () => ({
  resolveEffectiveTierForUser: async () => 'PRO'
}))
vi.mock('../../../server/utils/db', () => {
  const tx = {
    $queryRaw: vi.fn(),
    report: { create: mocks.createReport },
    auditLog: { findFirst: mocks.started, create: vi.fn(async () => ({ id: 'entry-1' })) }
  }
  return {
    prisma: {
      user: { findMany: mocks.users },
      reportTemplate: { findUnique: async () => null },
      report: { findMany: mocks.reports, deleteMany: mocks.deleteReports },
      auditLog: { findMany: mocks.entries },
      $transaction: (run: any) => run(tx)
    }
  }
})

const run = async (at: string) => {
  vi.useFakeTimers({ now: new Date(at) })
  try {
    return await (weeklySummaryCron as any).run()
  } finally {
    vi.useRealTimers()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.users.mockResolvedValue([])
  mocks.entries.mockResolvedValue([])
  mocks.reports.mockResolvedValue([])
  mocks.started.mockResolvedValue(null)
})

const athlete = {
  id: 'user-1',
  timezone: 'America/Los_Angeles',
  aiConsentGranted: true,
  workouts: [{ date: new Date('2026-11-09T17:00:00Z') }]
}

it('queues the report with the timezone its week is counted in', async () => {
  mocks.users.mockResolvedValue([athlete])

  await run('2026-11-16T03:20:00Z')

  expect(mocks.dispatch.mock.calls[0]![1]).toMatchObject({ timezone: 'America/Los_Angeles' })
})

it('starts none when a run at the same time already did', async () => {
  mocks.users.mockResolvedValue([athlete])
  mocks.started.mockResolvedValue({ id: 'other' })

  await expect(run('2026-11-16T03:20:00Z')).resolves.toMatchObject({ started: 0, failed: 0 })

  expect(mocks.createReport).not.toHaveBeenCalled()
  expect(mocks.dispatch).not.toHaveBeenCalled()
})

it.each([
  ['queues again after a few days', '2026-11-08T19:20:00Z', 1, 0],
  ['removes it once the next week is near', '2026-11-01T19:20:00Z', 0, 1]
])('a report that was never queued: %s', async (_name, createdAt, queued, removed) => {
  mocks.entries.mockResolvedValue([
    { resourceId: 'report-1', createdAt: new Date(createdAt), metadata: { timezone: 'UTC' } }
  ])
  mocks.reports.mockResolvedValue([{ id: 'report-1', userId: 'user-1' }])

  await run('2026-11-12T12:20:00Z')

  expect(mocks.entries.mock.calls[0]![0].where.createdAt.gte).toEqual(
    new Date('2026-10-08T12:20:00Z')
  )
  expect(mocks.dispatch).toHaveBeenCalledTimes(queued)
  expect(mocks.deleteReports).toHaveBeenCalledTimes(removed)
})

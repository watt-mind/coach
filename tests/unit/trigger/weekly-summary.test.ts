import { beforeEach, expect, it, vi } from 'vitest'
import { weeklySummaryCron } from '../../../trigger/weekly-summary'

const mocks = vi.hoisted(() => ({
  users: vi.fn(),
  entries: vi.fn(),
  reports: vi.fn(),
  createReport: vi.fn(),
  createEntry: vi.fn(),
  dispatch: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatch }))
vi.mock('../../../server/utils/quotas/engine', () => ({
  resolveEffectiveTierForUser: async () => 'PRO'
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findMany: mocks.users },
    reportTemplate: { findUnique: async () => null },
    report: { findMany: mocks.reports, create: mocks.createReport },
    auditLog: { findMany: mocks.entries, create: mocks.createEntry },
    $transaction: (operations: any[]) => Promise.all(operations)
  }
}))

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
  mocks.createEntry.mockResolvedValue({ id: 'entry-1' })
})

it('tags the run and its log entry with the report', async () => {
  mocks.users.mockResolvedValue([
    {
      id: 'user-1',
      timezone: 'UTC',
      aiConsentGranted: true,
      workouts: [{ date: new Date('2026-11-07T10:00:00Z') }]
    }
  ])

  await expect(run('2026-11-08T19:20:00Z')).resolves.toMatchObject({ started: 1, failed: 0 })

  const reportId = mocks.createReport.mock.calls[0]![0].data.id
  expect(mocks.createEntry.mock.calls[0]![0].data.resourceId).toBe(reportId)
  expect(mocks.dispatch.mock.calls[0]![2]).toMatchObject({
    id: `weekly-summary:${reportId}`,
    tags: ['user:user-1', `report:${reportId}`]
  })
})

it('queues a stored report again under the same run id', async () => {
  mocks.entries.mockResolvedValue([{ resourceId: 'report-1' }])
  mocks.reports.mockResolvedValue([{ id: 'report-1', userId: 'user-1' }])

  await run('2026-11-08T20:20:00Z')

  expect(mocks.reports.mock.calls[0]![0].where).toEqual({
    id: { in: ['report-1'] },
    status: 'PENDING'
  })
  expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith(
    'generate-weekly-report',
    { userId: 'user-1', reportId: 'report-1', automatic: true },
    expect.objectContaining({ id: 'weekly-summary:report-1' })
  )
})

it('checks for interrupted reports but skips candidate scans outside Sunday evening worldwide', async () => {
  for (const at of ['2026-11-03T19:20Z', '2026-11-05T05:20Z', '2026-11-06T22:20Z']) {
    await expect(run(at)).resolves.toEqual({ success: true, due: 0, started: 0, failed: 0 })
  }
  expect(mocks.entries).toHaveBeenCalledTimes(3)
  expect(mocks.users).not.toHaveBeenCalled()
})

it.each([
  ['Pacific/Kiritimati', '2026-11-08T05:20Z'],
  ['Etc/GMT+12', '2026-11-09T08:20Z']
])(
  'keeps the same weekly eligibility in %s without reading years of workouts',
  async (timezone, at) => {
    const now = new Date(at)
    const day = 86_400_000
    const history = Array.from({ length: 5000 }, (_, i) => ({ date: new Date(+now - i * day) }))
    let scanned = 0
    mocks.users.mockImplementation(async ({ select }) => {
      const { gte, lte } = select.workouts.where.date
      const rows = history.filter(({ date }) => (!gte || date >= gte) && date <= lte)
      scanned = rows.length
      return [{ id: 'athlete', timezone, aiConsentGranted: true, workouts: rows.slice(0, 1) }]
    })
    await expect(run(at)).resolves.toEqual({ success: true, due: 1, started: 1, failed: 0 })
    expect(scanned).toBeLessThanOrEqual(9)
  }
)

it('only scans candidates during the worldwide Sunday evening window', async () => {
  for (let hour = 0; hour < 168; hour++) {
    await run(new Date(Date.UTC(2026, 10, 8, hour, 20)).toISOString())
  }
  expect(mocks.entries).toHaveBeenCalledTimes(168)
  expect(mocks.users).toHaveBeenCalledTimes(28)
})

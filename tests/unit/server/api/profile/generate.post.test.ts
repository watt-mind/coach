import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), dispatch: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatch }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { report: { create: mocks.create, update: mocks.update } }
}))

const generate = async () =>
  ((await import('../../../../../server/api/profile/generate.post')).default as any)({})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.create.mockResolvedValue({ id: 'report-1' })
})

it('marks the report as failed when the job cannot be started', async () => {
  mocks.dispatch.mockRejectedValue(new Error('queue down'))
  await expect(generate()).rejects.toThrow('queue down')
  expect(mocks.update).toHaveBeenCalledWith({
    where: { id: 'report-1' },
    data: { status: 'FAILED' }
  })
})

it('leaves the report to the job once it was started', async () => {
  mocks.dispatch.mockResolvedValue({ id: 'run-1' })
  expect(await generate()).toMatchObject({ reportId: 'report-1', jobId: 'run-1' })
  expect(mocks.update).not.toHaveBeenCalled()
})

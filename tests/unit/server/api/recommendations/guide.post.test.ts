import { it, expect, vi } from 'vitest'
const { dispatch, findById, quota } = vi.hoisted(() => ({
  dispatch: vi.fn(async () => ({ id: 'job' })),
  findById: vi.fn(),
  quota: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: { findById }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: async () => ({ id: 'user' }) } }
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { email: 'test@example.com' } })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: dispatch }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: quota }))
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (error: unknown) => error)
vi.stubGlobal('getRouterParam', () => 'missing')
it('declines missing or unowned advice before checking quota or dispatching', async () => {
  const { default: handler } =
    await import('../../../../../server/api/recommendations/[id]/guide.post')
  await expect((handler as any)({})).rejects.toMatchObject({ statusCode: 404 })
  expect(findById).toHaveBeenCalledWith('missing', 'user')
  expect(quota).not.toHaveBeenCalled()
  expect(dispatch).not.toHaveBeenCalled()
})

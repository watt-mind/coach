import { expect, it, vi } from 'vitest'
import { wasTaskRunCanceled } from '../../../../../server/utils/task-dispatcher'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'redis:1')
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  getTaskRun: vi.fn(async () => null),
  wasTaskRunCanceled: vi.fn()
}))

it('tells a cancelled run apart from one that is no longer stored', async () => {
  const { default: handler } = await import('../../../../../server/api/runs/[id].get')
  vi.mocked(wasTaskRunCanceled).mockResolvedValueOnce(true).mockResolvedValueOnce(false)

  await expect((handler as any)({})).resolves.toEqual({ id: 'redis:1', status: 'CANCELED' })
  await expect((handler as any)({})).rejects.toMatchObject({ statusCode: 404 })
  expect(wasTaskRunCanceled).toHaveBeenCalledWith('redis:1', 'user-1')
})

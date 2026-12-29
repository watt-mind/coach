import { beforeEach, describe, expect, it, vi } from 'vitest'
import { activityRecommendationRepository } from '../../../../../server/utils/repositories/activityRecommendationRepository'
import { cancelTaskRun, getTaskRun } from '../../../../../server/utils/task-dispatcher'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'run_1')
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  cancelTaskRun: vi.fn(),
  getTaskRun: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: { failUnfinished: vi.fn().mockResolvedValue({ count: 0 }) }
}))

const remove = async () => {
  const { default: handler } = await import('../../../../../server/api/runs/[id].delete')
  return (handler as any)({})
}

describe('DELETE /api/runs/:id', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getTaskRun).mockResolvedValue({
      tags: ['user:user-1', 'recommendation:rec-1']
    } as any)
  })

  it('ends the recommendation of the cancelled run', async () => {
    vi.mocked(cancelTaskRun).mockResolvedValue({ canceled: true })

    await expect(remove()).resolves.toEqual({ success: true })
    expect(activityRecommendationRepository.failUnfinished).toHaveBeenCalledExactlyOnceWith(
      'rec-1',
      'user-1'
    )
  })

  it('leaves the recommendation alone when the run goes on', async () => {
    vi.mocked(cancelTaskRun).mockResolvedValue({ canceled: false, reason: 'ALREADY_RUNNING' })

    await expect(remove()).rejects.toMatchObject({ statusCode: 409 })
    expect(activityRecommendationRepository.failUnfinished).not.toHaveBeenCalled()
  })
})

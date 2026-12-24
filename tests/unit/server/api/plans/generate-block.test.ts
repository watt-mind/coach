import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

const { getById, checkQuota, dispatchTask } = vi.hoisted(() => ({
  getById: vi.fn(),
  checkQuota: vi.fn(),
  dispatchTask: vi.fn(async () => ({ id: 'run-1' }))
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/trainingBlockRepository', () => ({
  trainingBlockRepository: { getById }
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

const generate = (await import('../../../../../server/api/plans/generate-block.post'))
  .default as any

describe('POST /api/plans/generate-block (CW-1170)', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['ABANDONED', 'ARCHIVED'])(
    'refuses a plan that is %s, using no quota',
    async (status) => {
      getById.mockResolvedValue({ id: 'block-1', plan: { userId: 'user-1', status } })
      await expect(generate({ body: { blockId: 'block-1' } })).rejects.toMatchObject({
        statusCode: 409
      })
      expect(checkQuota).not.toHaveBeenCalled()
      expect(dispatchTask).not.toHaveBeenCalled()
    }
  )

  it.each(['DRAFT', 'ACTIVE', 'COMPLETED'])('generates for a plan that is %s', async (status) => {
    getById.mockResolvedValue({ id: 'block-1', plan: { userId: 'user-1', status } })
    await expect(generate({ body: { blockId: 'block-1' } })).resolves.toMatchObject({
      success: true
    })
    expect(checkQuota).toHaveBeenCalled()
  })
})

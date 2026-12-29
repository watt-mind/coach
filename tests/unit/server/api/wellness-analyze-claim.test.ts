import { beforeEach, describe, expect, it, vi } from 'vitest'

const { wellness, dispatchTask } = vi.hoisted(() => ({
  wellness: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  dispatchTask: vi.fn()
}))
const wellnessId = '3f0c1d52-7a0b-4c7e-9d43-0f5a1b2c3d4e'

vi.mock('../../../../server/utils/auth-guard', () => ({ requireAuth: async () => ({ id: 'u1' }) }))
vi.mock('../../../../server/utils/db', () => ({ prisma: { wellness } }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../server/utils/task-run-events', () => ({ publishTaskRunStartedEvent: vi.fn() }))
vi.mock('../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('readValidatedBody', async () => ({ wellnessId }))
vi.stubGlobal('getRouterParam', () => wellnessId)

describe.each([
  ['body', () => import('../../../../server/api/wellness/analyze.post')],
  ['path', () => import('../../../../server/api/wellness/[wellnessId]/analyze.post')]
])('starting a wellness analysis with the id in the %s', (_, load) => {
  beforeEach(() => {
    vi.clearAllMocks()
    wellness.findUnique.mockResolvedValue({
      id: wellnessId,
      userId: 'u1',
      hrvSdnn: 55,
      aiAnalysisStatus: 'FAILED',
      updatedAt: new Date()
    })
    dispatchTask.mockResolvedValue({ id: 'run-1' })
  })

  it('starts one run when two requests arrive together', async () => {
    wellness.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    const { default: handler } = await load()

    const results = await Promise.all([(handler as any)({}), (handler as any)({})])

    expect(results).toEqual([{ status: 'PROCESSING', jobId: 'run-1' }, { status: 'PROCESSING' }])
    expect(dispatchTask).toHaveBeenCalledTimes(1)
    expect(dispatchTask).toHaveBeenCalledWith(
      'analyze-wellness',
      expect.objectContaining({ wellnessId }),
      expect.objectContaining({ tags: ['user:u1', `wellness:${wellnessId}`] })
    )
  })

  it.each([
    ['the earlier result', { aiAnalysisJson: { summary: 'Good' } }, 'COMPLETED'],
    ['a day without one', {}, 'FAILED']
  ])('keeps %s when the run cannot be started', async (_, stored, status) => {
    wellness.findUnique.mockResolvedValue({
      id: wellnessId,
      userId: 'u1',
      hrvSdnn: 55,
      aiAnalysisStatus: status,
      ...stored
    })
    wellness.updateMany.mockResolvedValue({ count: 1 })
    dispatchTask.mockRejectedValue(new Error('Redis is down'))
    vi.stubGlobal('createError', (error: object) => error)
    const { default: handler } = await load()

    await expect((handler as any)({})).rejects.toMatchObject({ statusCode: 500 })

    expect(wellness.updateMany).toHaveBeenLastCalledWith({
      where: { id: wellnessId, aiAnalysisStatus: 'PROCESSING' },
      data: { aiAnalysisStatus: status }
    })
  })

  it('says so before it starts when the day has nothing to analyze', async () => {
    wellness.findUnique.mockResolvedValue({ id: wellnessId, userId: 'u1', weight: 70 })
    const { default: handler } = await load()

    await expect((handler as any)({})).rejects.toMatchObject({ statusCode: 400 })

    expect(wellness.updateMany).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

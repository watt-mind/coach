import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('getRouterParam', (event: any) => event.id)
  vi.stubGlobal('getQuery', () => ({}))
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return { dispatch: vi.fn(), getByDate: vi.fn(), getById: vi.fn(), claim: vi.fn() }
})
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatch }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getByDate: mocks.getByDate,
    getById: mocks.getById,
    claimAnalysis: mocks.claim,
    create: vi.fn()
  }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({ metabolicService: {} }))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: {}
}))

const day = (aiAnalysisStatus: string) => ({
  id: 'n1',
  aiAnalysisStatus,
  updatedAt: new Date()
})

const analyze = async (id: string) => {
  const { default: handler } = await import('../../../../../server/api/nutrition/[id]/analyze.post')
  return (handler as any)({ id })
}

describe('analysis of a nutrition day (CW-1460)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.dispatch.mockResolvedValue({ id: 'job' })
  })

  it('queues a job for a day that was edited before the claim', async () => {
    mocks.getByDate.mockResolvedValue(day('COMPLETED'))
    mocks.getById.mockResolvedValue(day('NOT_STARTED'))
    mocks.claim.mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    expect(await analyze('2026-07-21')).toMatchObject({ jobId: 'job', status: 'PENDING' })
  })

  it('reports the analysis another request claimed', async () => {
    mocks.getByDate.mockResolvedValue(day('NOT_STARTED'))
    mocks.getById.mockResolvedValue(day('PENDING'))
    mocks.claim.mockResolvedValue(false)

    expect(await analyze('2026-07-21')).toMatchObject({ status: 'PENDING' })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it('takes no date that does not exist', async () => {
    const { default: get } = await import('../../../../../server/api/nutrition/[id].get')
    await expect(analyze('2026-02-29')).rejects.toMatchObject({ statusCode: 400 })
    await expect((get as any)({ id: '2026-02-29' })).rejects.toMatchObject({ statusCode: 400 })
    expect(mocks.getByDate).not.toHaveBeenCalled()
  })
})

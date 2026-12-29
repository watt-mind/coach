import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { H3Event } from 'h3'

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  getById: vi.fn(),
  updateMany: vi.fn()
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatch }))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

describe('POST /api/workouts/:id/analyze (CW-1122)', () => {
  let handler: (event: H3Event) => Promise<any>
  const pendingSince = (ageMs: number) =>
    mocks.getById.mockResolvedValue({
      aiAnalysisStatus: 'PENDING',
      updatedAt: new Date(Date.now() - ageMs)
    })

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.stubGlobal('defineRouteMeta', vi.fn())
    vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
    vi.stubGlobal('getRouterParam', () => 'workout-1')
    vi.stubGlobal('workoutRepository', { getById: mocks.getById, updateMany: mocks.updateMany })
    mocks.updateMany.mockResolvedValue({ count: 1 })
    mocks.dispatch.mockResolvedValue({ id: 'run-1' })
    handler = (await import('../../../../../server/api/workouts/[id]/analyze.post')).default as any
  })

  it('queues without a fixed job id', async () => {
    mocks.getById.mockResolvedValue({ aiAnalysisStatus: 'COMPLETED', updatedAt: new Date() })
    await handler({} as H3Event)
    expect(mocks.dispatch.mock.calls[0]![2]).not.toHaveProperty('id')
    expect(mocks.dispatch.mock.calls[0]![2].tags).toEqual(['user:athlete', 'workout:workout-1'])
  })

  it('does not queue a second job for a fresh request', async () => {
    pendingSince(1000)
    await expect(handler({} as H3Event)).resolves.toMatchObject({ status: 'PENDING' })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it.each([
    ['a live', 14, 0],
    ['a dead', 16, 1]
  ])('treats %s run by the age of its PROCESSING status', async (_run, ageMinutes, jobs) => {
    mocks.getById.mockResolvedValue({
      aiAnalysisStatus: 'PROCESSING',
      updatedAt: new Date(Date.now() - ageMinutes * 60 * 1000)
    })
    await handler({} as H3Event)
    expect(mocks.dispatch).toHaveBeenCalledTimes(jobs)
  })

  it('restarts a request that has been pending too long', async () => {
    pendingSince(10 * 60 * 1000)
    await handler({} as H3Event)
    expect(mocks.dispatch).toHaveBeenCalledOnce()
  })

  it('starts the analysis of a result that was outdated before the claim', async () => {
    mocks.getById
      .mockResolvedValueOnce({ aiAnalysisStatus: 'COMPLETED', updatedAt: new Date() })
      .mockResolvedValue({ aiAnalysisStatus: 'OUTDATED', updatedAt: new Date() })
    mocks.updateMany.mockResolvedValueOnce({ count: 0 })
    await expect(handler({} as H3Event)).resolves.toMatchObject({ jobId: 'run-1' })
    expect(mocks.updateMany.mock.calls[1]![0]).toMatchObject({ aiAnalysisStatus: 'OUTDATED' })
  })

  it.each([
    ['COMPLETED', 'Good ride', 'COMPLETED'],
    ['OUTDATED', 'Good ride', 'OUTDATED'],
    ['PENDING', null, 'FAILED']
  ])('keeps the result of a %s workout when no job starts', async (before, aiAnalysis, after) => {
    vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.getById.mockResolvedValue({
      aiAnalysisStatus: before,
      aiAnalysis,
      updatedAt: new Date(0)
    })
    mocks.dispatch.mockRejectedValueOnce(new Error('queue down'))
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 500 })
    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      { id: 'workout-1', userId: 'athlete', aiAnalysisStatus: 'PENDING' },
      { aiAnalysisStatus: after }
    )
  })

  it('reports a conflict, not a start, when the claim keeps failing', async () => {
    vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
    mocks.getById.mockResolvedValue({ aiAnalysisStatus: 'COMPLETED', updatedAt: new Date() })
    mocks.updateMany.mockResolvedValue({ count: 0 })
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 409 })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })
})

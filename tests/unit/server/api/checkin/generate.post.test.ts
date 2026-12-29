import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('readBody', async () => ({}))
  return { getByDate: vi.fn(), dispatch: vi.fn(), isRunning: vi.fn(async () => false) }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/dailyCheckinRepository', () => ({
  dailyCheckinRepository: { getByDate: mocks.getByDate }
}))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: async () => 'UTC',
  getUserLocalDate: () => new Date('2026-03-15T00:00:00Z')
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: mocks.dispatch,
  isTaskRunningForUser: mocks.isRunning
}))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

describe('POST /api/checkin/generate', () => {
  beforeEach(() => {
    mocks.getByDate.mockResolvedValue(null)
    mocks.dispatch.mockResolvedValue({ id: 'run-1' })
  })

  it('looks only for a run of today, and marks the one it starts', async () => {
    const handler = (await import('../../../../../server/api/checkin/generate.post')).default
    await (handler as any)({})
    expect(mocks.isRunning).toHaveBeenLastCalledWith(
      'generate-daily-checkin',
      'user-1',
      undefined,
      new Date('2026-03-15T00:00:00Z')
    )
    expect(mocks.dispatch.mock.lastCall?.[2].tags).toContain('day:2026-03-15')
  })

  it('queues regeneration for the version the athlete saw', async () => {
    const handler = (await import('../../../../../server/api/checkin/generate.post')).default
    const updatedAt = new Date('2026-03-15T10:00Z')
    mocks.getByDate.mockResolvedValueOnce({ id: 'c1', status: 'COMPLETED', updatedAt })
    vi.stubGlobal('readBody', vi.fn().mockResolvedValueOnce({ force: true }).mockResolvedValue({}))
    await (handler as any)({})
    expect(mocks.dispatch.mock.lastCall?.[1]).toMatchObject({
      checkinId: 'c1',
      expectedUpdatedAt: updatedAt.toISOString()
    })
  })

  it('queues the exact questions and answers before polling can change the timestamp', async () => {
    const handler = (await import('../../../../../server/api/checkin/generate.post')).default
    const questions = [{ id: 'q1', text: 'Rested?', answer: 'NO' }]
    mocks.getByDate.mockResolvedValueOnce({
      id: 'c1',
      status: 'PROCESSING',
      updatedAt: new Date(),
      questions
    })
    vi.stubGlobal('readBody', vi.fn().mockResolvedValueOnce({ force: true }).mockResolvedValue({}))
    await (handler as any)({})
    expect(mocks.dispatch.mock.lastCall?.[1].expectedQuestions).toEqual(questions)
  })

  it.each([
    [{ id: 'c1', status: 'COMPLETED', updatedAt: new Date(), questions: [] }, true],
    [null, false]
  ])('starts no second job while one is queued or running', async (checkin, force) => {
    const handler = (await import('../../../../../server/api/checkin/generate.post')).default
    mocks.dispatch.mockClear()
    mocks.getByDate.mockResolvedValueOnce(checkin)
    mocks.isRunning.mockResolvedValueOnce(true)
    vi.stubGlobal('readBody', vi.fn().mockResolvedValueOnce({ force }).mockResolvedValue({}))
    expect(await (handler as any)({})).toMatchObject({ status: 'PENDING', questions: [] })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it('dispatches two requests for one day under the same key', async () => {
    const handler = (await import('../../../../../server/api/checkin/generate.post')).default

    await (handler as any)({})
    await (handler as any)({})

    const keys = mocks.dispatch.mock.calls.map((call) => call[2].idempotencyKey)
    expect(keys[0]).toBe(`user-1-${Date.UTC(2026, 2, 15)}`)
    expect(keys[1]).toBe(keys[0])
  })
})

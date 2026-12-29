import { beforeEach, describe, expect, it, vi } from 'vitest'

import { checkQuota } from '../../../../../server/utils/quotas/engine'

const h = vi.hoisted(() => ({
  calls: [] as string[],
  fail: vi.fn().mockResolvedValue({ count: 0 }),
  dispatch: vi.fn(),
  keys: new Map<string, string>(),
  redisDown: false,
  body: { userFeedback: 'Tired legs' } as Record<string, string>,
  rows: [] as { id: string; date: Date; createdAt: Date; status: string }[]
}))
const step =
  (name: string, result?: unknown) =>
  async (..._args: unknown[]) => {
    h.calls.push(name)
    return result
  }

vi.mock('../../../../../server/utils/shared-lock', () => ({
  getFailFastRedis: async () => {
    if (h.redisDown) throw new Error('Connection is closed.')
    return {
      set: async (key: string, value: string, _ex: string, _sec: number, nx?: string) =>
        nx && h.keys.has(key) ? null : (h.keys.set(key, value), 'OK'),
      get: async (key: string) => h.keys.get(key) ?? null,
      del: async (key: string) => h.keys.delete(key)
    }
  }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    activityRecommendation: {
      findFirst: async ({ where }: any) =>
        h.rows
          .filter((row) =>
            where.id
              ? row.id === where.id
              : +row.date === +where.date && where.status.in.includes(row.status)
          )
          .sort((a, b) => +b.createdAt - +a.createdAt)[0] ?? null
    }
  }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: async () => 'UTC',
  getUserLocalDate: () => new Date('2026-03-10T00:00:00Z')
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/recommendation-inputs', () => ({
  FINISHED_STATUSES: ['COMPLETED', 'DISMISSED'],
  logManualRecommendation: step('log')
}))
vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: {
    failUnfinished: h.fail,
    createProcessingPlaceholder: step('store', { id: 'rec-1' })
  }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: h.dispatch.mockImplementation(step('start', { id: 'job-1' }))
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async () => h.body)

beforeEach(() => h.keys.clear())

it('logs the data of a manual request before its advice is stored (CW-1349)', async () => {
  const { default: handler } = await import('../../../../../server/api/recommendations/today.post')
  await expect((handler as any)({})).resolves.toMatchObject({ recommendationId: 'rec-1' })
  // A sync takes advice for the result of the logged run only when it was stored after it.
  expect(h.calls).toEqual(['log', 'store', 'start'])
})

it('passes on when the quota is free again', async () => {
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  const data = { code: 'quota_exceeded', params: { hours: 3 } }
  vi.mocked(checkQuota).mockRejectedValueOnce(
    Object.assign(new Error('Quota exceeded'), { statusCode: 429, data })
  )
  const { default: handler } = await import('../../../../../server/api/recommendations/today.post')
  await expect((handler as any)({})).rejects.toMatchObject({ statusCode: 429, data })
})

it('fails the pending record when dispatch fails', async () => {
  const { default: handler } = await import('../../../../../server/api/recommendations/today.post')
  h.dispatch.mockRejectedValueOnce(new Error('queue down'))
  await expect((handler as any)({})).rejects.toThrow('queue down')
  expect(h.fail).toHaveBeenCalledWith('rec-1', 'user-1')
})

it('starts one follow-up for a run, however many tabs ask', async () => {
  const { default: handler } = await import('../../../../../server/api/recommendations/today.post')
  h.body = { followUpOf: 'run-1' }
  h.dispatch.mockClear()
  h.dispatch.mockRejectedValueOnce(new Error('queue down'))
  await expect((handler as any)({})).rejects.toThrow('queue down')
  // The failed attempt does not count.
  await expect((handler as any)({})).resolves.toMatchObject({ recommendationId: 'rec-1' })
  await expect((handler as any)({})).resolves.toEqual({ success: true, duplicate: true })
  expect(h.dispatch).toHaveBeenCalledTimes(2)
})

it('starts a follow-up, and reports its failure, while Redis is away', async () => {
  const { default: handler } = await import('../../../../../server/api/recommendations/today.post')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  h.body = { followUpOf: 'run-2' }
  h.redisDown = true
  try {
    h.dispatch.mockRejectedValueOnce(new Error('task service down'))
    await expect((handler as any)({})).rejects.toThrow('task service down')
    await expect((handler as any)({})).resolves.toMatchObject({ recommendationId: 'rec-1' })
  } finally {
    h.redisDown = false
  }
})

describe('feedback on advice', () => {
  const row = (id: string, day: string, status = 'COMPLETED') => ({
    id,
    date: new Date(day),
    createdAt: new Date(`${day}T0${h.rows.length + 1}:00:00Z`),
    status
  })
  const send = async (body: Record<string, string>) => {
    const { default: handler } =
      await import('../../../../../server/api/recommendations/today.post')
    h.body = body
    return (handler as any)({})
  }

  it.each([
    ['a day that is over', 'yesterday', 'a day that is over'],
    ['advice that was replaced', 'first', 'newer advice']
  ])('is refused for %s', async (_name, recommendationId, reason) => {
    h.rows = []
    h.rows.push(row('yesterday', '2026-03-09'))
    h.rows.push(row('first', '2026-03-10'))
    h.rows.push(row('second', '2026-03-10', 'DISMISSED'))
    h.dispatch.mockClear()
    await expect(send({ userFeedback: 'Harder', recommendationId })).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining(reason)
    })
    expect(h.dispatch).not.toHaveBeenCalled()
    await expect(
      send({ userFeedback: 'Harder', recommendationId: 'second' })
    ).resolves.toMatchObject({ recommendationId: 'rec-1' })
  })

  it('starts one job for the same words, also from an app that does not name the advice', async () => {
    h.rows = []
    h.rows.push(row('advice', '2026-03-10'))
    h.dispatch.mockClear()
    await send({ userFeedback: 'Easier' })
    expect(await send({ userFeedback: 'Easier', recommendationId: 'advice' })).toEqual({
      success: true,
      duplicate: true
    })
    await send({ userFeedback: 'Only 30 minutes' })
    expect(h.dispatch).toHaveBeenCalledTimes(2)

    // The first one failed, so the athlete tries again.
    const [key] = [...h.keys.keys()]
    h.rows.push(row(h.keys.get(key!)!, '2026-03-10', 'FAILED'))
    expect(await send({ userFeedback: 'Easier' })).toMatchObject({ recommendationId: 'rec-1' })
  })
})

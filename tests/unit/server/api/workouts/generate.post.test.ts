import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/workouts/generate.post'

const dispatchTask = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return vi.fn()
})
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))

const generate = (body: object) => (handler as any)({ body })

beforeEach(() => {
  vi.clearAllMocks()
  dispatchTask.mockResolvedValue({ id: 'run-1' })
})

describe('POST /api/workouts/generate', () => {
  it('keys a repeatable request to the athlete and its id', async () => {
    const requestId = '8b0f5c4e-6d3a-4f0b-9a5e-2f1c7d9e4a10'
    await generate({ type: 'Ride', requestId })

    expect(dispatchTask.mock.calls[0]![2]).toMatchObject({
      idempotencyKey: `generate-ad-hoc-workout:user-1:${requestId}`,
      idempotencyKeyTTL: '10m'
    })
  })

  it('still takes a request without an id', async () => {
    await generate({ type: 'Ride' })

    expect(dispatchTask.mock.calls[0]![2]).toEqual({ tags: ['user:user-1'] })
  })
})

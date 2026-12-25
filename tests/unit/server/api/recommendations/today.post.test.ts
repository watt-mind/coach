import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ calls: [] as string[] }))
const step =
  (name: string, result?: unknown) =>
  async (..._args: unknown[]) => {
    h.calls.push(name)
    return result
  }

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
  logManualRecommendation: step('log')
}))
vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: { createProcessingPlaceholder: step('store', { id: 'rec-1' }) }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: step('start', { id: 'job-1' })
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async () => ({ userFeedback: 'Tired legs' }))

it('logs the data of a manual request before its advice is stored (CW-1349)', async () => {
  const { default: handler } = await import('../../../../../server/api/recommendations/today.post')
  await expect((handler as any)({})).resolves.toMatchObject({ recommendationId: 'rec-1' })
  // A sync takes advice for the result of the logged run only when it was stored after it.
  expect(h.calls).toEqual(['log', 'store', 'start'])
})

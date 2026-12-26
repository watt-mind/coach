import { createApp, defineEventHandler, toWebHandler } from 'h3'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getPlanForRange } = vi.hoisted(() => ({ getPlanForRange: vi.fn() }))

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: vi.fn(async () => 'user-1')
}))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { getPlanForRange }
}))

// Sent through h3, as the status and body of the answer are the point
async function fetchPlan() {
  vi.stubGlobal('defineEventHandler', defineEventHandler)
  const handler = (await import('../../../../../server/api/nutrition/plan.get')).default
  const app = createApp()
  app.use(handler as any)
  return toWebHandler(app)(new Request('http://localhost/api/nutrition/plan?start=2026-12-28'))
}

describe('GET /api/nutrition/plan', () => {
  beforeEach(() => vi.clearAllMocks())

  it('answers a week without a plan with a JSON null the apps can read', async () => {
    getPlanForRange.mockResolvedValue(null)
    const response = await fetchPlan()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    await expect(response.json()).resolves.toBeNull()
  })

  it('answers with the plan', async () => {
    getPlanForRange.mockResolvedValue({ id: 'plan-1', meals: [] })
    const response = await fetchPlan()

    await expect(response.json()).resolves.toEqual({ id: 'plan-1', meals: [] })
  })
})

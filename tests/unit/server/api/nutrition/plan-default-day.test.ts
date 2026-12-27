import { createApp, defineEventHandler, toWebHandler } from 'h3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const service = vi.hoisted(() => ({
  generateDraftPlan: vi.fn(async (..._args: any[]) => ({})),
  getPlanForRange: vi.fn(async (..._args: any[]) => ({})),
  getGroceryList: vi.fn(async (..._args: any[]) => ({}))
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: async () => ({ timezone: 'America/Los_Angeles' }) } }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: async () => 'user-1'
}))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: service
}))

beforeEach(() => {
  // 18:00 on January 5 in Los Angeles
  vi.useFakeTimers({ now: new Date('2026-01-06T02:00:00.000Z'), toFake: ['Date'] })
  vi.stubGlobal('defineEventHandler', defineEventHandler)
  vi.stubGlobal('getQuery', () => ({}))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each([
  ['plan/generate.post', 'POST', service.generateDraftPlan, '2026-01-11'],
  ['plan.get', 'GET', service.getPlanForRange, '2026-01-11'],
  ['grocery.get', 'GET', service.getGroceryList, '2026-01-06']
])('%s starts on the day of the athlete', async (path, method, called, lastDay) => {
  const [folder, name] = path.includes('/') ? path.split('/') : [null, path]
  const { default: handler } = folder
    ? await import(`../../../../../server/api/nutrition/plan/${name}.ts`)
    : await import(`../../../../../server/api/nutrition/${name}.ts`)
  const app = createApp()
  app.use(handler)
  await toWebHandler(app)(
    new Request('http://localhost/', { method, ...(method === 'POST' && { body: '{}' }) })
  )

  const [, start, end] = called.mock.calls[0]!
  expect(start.toISOString()).toBe('2026-01-05T00:00:00.000Z')
  expect(end.toISOString()).toBe(`${lastDay}T23:59:59.999Z`)
})

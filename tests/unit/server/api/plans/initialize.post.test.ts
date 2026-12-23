import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  findGoal: vi.fn(),
  findDrafts: vi.fn(),
  generate: vi.fn(),
  createPlan: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    goal: { findUnique: h.findGoal },
    user: { findUnique: vi.fn().mockResolvedValue({}) },
    trainingPlan: { findMany: h.findDrafts },
    workout: { aggregate: vi.fn().mockResolvedValue({ _sum: {} }) }
  }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/gemini', () => ({ generateStructuredAnalysis: h.generate }))
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: { create: h.createPlan }
}))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDate: (_timezone: string, date: Date) => date
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const handler = (await import('../../../../../server/api/plans/initialize.post')).default as any

const call = () =>
  handler({
    body: {
      goalId: 'goal-1',
      startDate: '2027-01-04T00:00:00.000Z',
      endDate: '2027-03-01T00:00:00.000Z'
    }
  })

const goalOf = (userId: string) => ({ id: 'goal-1', userId, title: 'Goal', events: [] })

describe('POST /api/plans/initialize goal ownership (CW-1146)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.findDrafts.mockResolvedValue([])
    h.generate.mockResolvedValue({ rationale: 'ok', blocks: [] })
    h.createPlan.mockResolvedValue({ id: 'plan-1' })
  })

  it.each([
    ['another user', goalOf('user-2')],
    ['nobody', null]
  ])('refuses a goal of %s before anything changes', async (_name, goal) => {
    h.findGoal.mockResolvedValue(goal)
    await expect(call()).rejects.toMatchObject({ statusCode: 404 })
    expect(h.findDrafts).not.toHaveBeenCalled()
    expect(h.generate).not.toHaveBeenCalled()
    expect(h.createPlan).not.toHaveBeenCalled()
  })

  it("creates a plan from the caller's own goal", async () => {
    h.findGoal.mockResolvedValue(goalOf('user-1'))
    await expect(call()).resolves.toMatchObject({ success: true, planId: 'plan-1' })
  })
})

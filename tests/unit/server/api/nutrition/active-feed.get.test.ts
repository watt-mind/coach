import { afterAll, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/nutrition/active-feed.get'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'

const stored = vi.hoisted(() => {
  const stored: { recommendation: any; settings: any } = { recommendation: null, settings: null }
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('prisma', {
    activityRecommendation: { findFirst: async () => stored.recommendation },
    userNutritionSettings: { findUnique: async () => stored.settings }
  })
  return stored
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: vi.fn().mockResolvedValue('Europe/Budapest')
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { getMealTargetContext: vi.fn().mockResolvedValue({}) }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn() }
}))

describe('GET /api/nutrition/active-feed', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    [[], 'Oatmeal with peanut butter'],
    [['PEANUTS'], undefined]
  ])('with the allergies %j recommends %s', async (foodAllergies, item) => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    stored.recommendation = {
      analysisJson: { meal_recommendation: { item: 'Oatmeal with peanut butter', carbs: 60 } }
    }
    stored.settings = { foodAllergies }

    const result = JSON.stringify(await (handler as any)({}))
    stored.recommendation = null

    expect(result.includes('peanut butter')).toBe(Boolean(item))
  })

  it.each([
    [{ reasoning: 'Eat this before your ride' }, false],
    [{ reasoning: 'Refuel', windowType: 'POST_WORKOUT', windowKey: 'POST_WORKOUT#1' }, false],
    [{ reasoning: 'Refuel', windowType: 'POST_WORKOUT', windowKey: 'POST_WORKOUT#2' }, true]
  ])('keeps the advice %j for a later recovery window: %s', async (advice, kept) => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    vi.mocked(metabolicService.getMealTargetContext).mockResolvedValueOnce({
      nextFuelingWindow: { type: 'POST_WORKOUT', windowKey: 'POST_WORKOUT#2' }
    } as any)
    stored.recommendation = {
      analysisJson: { meal_recommendation: { item: 'Toast', timing: 'Now', ...advice } }
    }

    const result: any = await (handler as any)({})
    stored.recommendation = null

    expect(Boolean(result.mealRecommendation)).toBe(kept)
  })

  it('takes no meal from dismissed advice, nor from the one before it', async () => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    const analysisJson = { meal_recommendation: { item: 'Toast' } }
    const find = vi.fn(async ({ where }: any) =>
      where.status.in.includes('DISMISSED')
        ? { status: 'DISMISSED', analysisJson }
        : { status: 'COMPLETED', analysisJson }
    )
    const { findFirst } = (globalThis as any).prisma.activityRecommendation
    ;(globalThis as any).prisma.activityRecommendation.findFirst = find
    const result: any = await (handler as any)({})
    ;(globalThis as any).prisma.activityRecommendation.findFirst = findFirst
    expect(result.mealRecommendation).toBe(null)
  })

  it.each([
    [['ride'], ['run'], false],
    [['ride', 'run'], ['run'], false],
    [['ride'], ['completed', 'ride'], true],
    [undefined, ['run'], true]
  ])('keeps advice for the sessions %j when the window serves %j: %s', async (made, next, kept) => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    const window = { type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#1' }
    vi.mocked(metabolicService.getMealTargetContext).mockResolvedValueOnce({
      nextFuelingWindow: { ...window, plannedWorkoutIds: next }
    } as any)
    stored.recommendation = {
      analysisJson: {
        meal_recommendation: {
          item: 'Toast',
          windowType: window.type,
          windowKey: window.windowKey,
          plannedWorkoutIds: made
        }
      }
    }

    const result: any = await (handler as any)({})
    stored.recommendation = null

    expect(Boolean(result.mealRecommendation)).toBe(kept)
  })

  it.each([
    ['2026-03-29', '2026-03-29T10:00:00.000Z'],
    ['2026-10-25', '2026-10-25T11:00:00.000Z']
  ])('reads a stored HH:mm as clock time on %s', async (date, instant) => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { id: 'n1', date: new Date(`${date}T00:00:00Z`), lunch: [{ name: 'Rice', date: '12:00' }] }
    ] as any)

    const result: any = await (handler as any)({})

    expect(result.recentItems[0].loggedAt.toISOString()).toBe(instant)
  })

  it('reports only what was absorbed by now', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-21T08:31:00Z') })
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      {
        id: 'n1',
        date: new Date('2026-07-21T00:00:00Z'),
        snacks: [
          { name: 'Gel', carbs: 25, absorptionType: 'RAPID', logged_at: '2026-07-21T08:15:00Z' }
        ]
      }
    ] as any)

    const result: any = await (handler as any)({})
    vi.useRealTimers()

    // 16 minutes after a rapid gel
    expect(result.recentItems[0].absorptionProgress).toBe(17)
  })

  it("reads Yazio's time without an offset as the athlete's local time", async () => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      {
        id: 'n1',
        date: new Date('2026-07-21T00:00:00Z'),
        lunch: [{ name: 'Rice', logged_at: '2026-07-21 12:00:00' }]
      }
    ] as any)

    const result: any = await (handler as any)({})

    expect(result.recentItems[0].loggedAt.toISOString()).toBe('2026-07-21T10:00:00.000Z')
  })
})

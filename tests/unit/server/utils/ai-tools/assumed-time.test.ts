import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nutritionTools } from '../../../../../server/utils/ai-tools/nutrition'
import { journeyTools } from '../../../../../server/utils/ai-tools/journey'
import { hashToolArgs } from '../../../../../server/utils/chat/turns'

const { create, recordEvent } = vi.hoisted(() => ({
  create: vi.fn(async (data) => ({ id: 'day', ...data })),
  recordEvent: vi.fn(async (input) => ({ event: { id: 'e', ...input } }))
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { auditLog: { create: vi.fn() } } }))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol(),
  nutritionRepository: { getByDate: async () => null, create }
}))
vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: async () => ({ mealPattern: null })
}))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileAfterChange: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/journeyService', () => ({
  journeyService: { recordEvent }
}))
vi.mock('../../../../../server/utils/nutrition/intra-fluid', () => ({
  getIntraWorkoutFluidStatus: vi.fn()
}))

const settings = { aiRequireToolApproval: true } as any
const zone = 'Europe/Budapest'
const nutrition = nutritionTools('runner', zone, settings) as any
const journey = journeyTools('runner', zone, settings) as any
const approved = { context: { isApproved: true } }
const food = { name: 'Oats', calories: 380, protein: 12, carbs: 64, fat: 7 }
const event = { event_type: 'SYMPTOM', category: 'FATIGUE', severity: 3 }

const proposedAt = new Date('2026-12-28T17:15:00Z') // 18:15 local
const approvedAt = new Date('2026-12-29T08:00:00Z')
const at = (now: Date) => vi.setSystemTime(now)
const saved = () => create.mock.calls[0]![0]

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  at(proposedAt)
})
afterEach(() => vi.useRealTimers())

describe('entries without a time, approved a day later', () => {
  it('saves a meal at the time it was proposed', async () => {
    const args = nutrition.log_nutrition_meal.inputSchema.parse({
      date: '2026-12-28',
      meal_type: 'dinner',
      items: [food]
    })
    expect(args.items[0].assumed_time).toBe('2026-12-28T18:15:00+01:00')

    at(approvedAt)
    const result = await nutrition.log_nutrition_meal.execute(args, approved)

    expect(saved().dinner[0].logged_at).toBe(proposedAt.toISOString())
    expect(saved().dinner[0]).not.toHaveProperty('assumed_time')
    expect(result.logged_times[0]).toMatchObject({ local_time: '18:15', assumed: true })
  })

  it('saves a meal told late in the day at its scheduled time', async () => {
    at(new Date('2026-12-28T22:50:00Z')) // 23:50 local
    const args = nutrition.log_nutrition_meal.inputSchema.parse({
      date: '2026-12-28',
      meal_type: 'breakfast',
      items: [food]
    })

    const result = await nutrition.log_nutrition_meal.execute(args, {})

    expect(saved().breakfast[0].logged_at).toBe('2026-12-28T06:00:00.000Z')
    expect(result.logged_times[0]).toMatchObject({ local_time: '07:00', assumed: true })
  })

  it('saves a meal eaten well before its usual time when it was told', async () => {
    const now = new Date('2026-12-28T14:30:00Z') // 15:30 local
    at(now)
    const args = nutrition.log_nutrition_meal.inputSchema.parse({
      date: '2026-12-28',
      meal_type: 'dinner',
      items: [food]
    })

    const result = await nutrition.log_nutrition_meal.execute(args, {})

    expect(Date.parse(saved().dinner[0].logged_at)).toBe(now.getTime())
    expect(result.logged_times[0]).toMatchObject({ local_time: '15:30', assumed: true })
  })

  it.each(['ADD', 'SET'])('saves a drink (%s) at the time it was proposed', async (mode) => {
    const args = nutrition.log_hydration_intake.inputSchema.parse({
      date: '2026-12-28',
      volume_ml: 500,
      mode
    })

    at(approvedAt)
    await nutrition.log_hydration_intake.execute(args, approved)

    expect(saved().snacks[0].logged_at).toBe(proposedAt.toISOString())
  })

  it('keeps the clock time of the proposal for a drink of an earlier day', async () => {
    const args = nutrition.log_hydration_intake.inputSchema.parse({
      date: '2026-12-27',
      volume_ml: 500
    })

    at(approvedAt)
    await nutrition.log_hydration_intake.execute(args, approved)

    expect(saved().snacks[0].logged_at).toBe('2026-12-27T17:15:00.000Z')
  })

  it('saves a wellness event at the time it was proposed', async () => {
    const args = journey.record_wellness_event.inputSchema.parse(event)

    at(approvedAt)
    await journey.record_wellness_event.execute(args, approved)

    expect(recordEvent.mock.calls[0]![0]).toMatchObject({
      timestamp: proposedAt,
      repeatWindowMs: expect.any(Number)
    })
  })

  it('still knows a repeated call as the same one', () => {
    const calls = () => [
      nutrition.log_nutrition_meal.inputSchema.parse({
        date: '2026-12-28',
        meal_type: 'dinner',
        items: [food]
      }),
      nutrition.log_hydration_intake.inputSchema.parse({ date: '2026-12-28', volume_ml: 500 }),
      journey.record_wellness_event.inputSchema.parse(event)
    ]
    const first = calls()
    at(new Date('2026-12-28T17:20:00Z'))
    const second = calls()

    expect(second).not.toEqual(first)
    expect(second.map(hashToolArgs)).toEqual(first.map(hashToolArgs))
  })

  it('adds no time where one was named', () => {
    const args = nutrition.log_hydration_intake.inputSchema.parse({
      date: '2026-12-28',
      volume_ml: 500,
      logged_at: '09:00'
    })

    expect(args).not.toHaveProperty('assumed_time')
  })
})

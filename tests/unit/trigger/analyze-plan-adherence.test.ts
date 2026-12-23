import { describe, expect, it, vi } from 'vitest'
import { adherenceSchema, analyzePlanAdherenceTask } from '../../../trigger/analyze-plan-adherence'

const { generate } = vi.hoisted(() => ({ generate: vi.fn() }))

vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: generate }))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workout: { findUnique: vi.fn().mockResolvedValue({ userId: 'u1', user: {} }) },
    plannedWorkout: { findUnique: vi.fn().mockResolvedValue({ title: 'Easy' }) },
    planAdherence: {
      upsert: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 })
    }
  }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout) => workout)
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn() }
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/workout-insight-email', () => ({
  queueWorkoutInsightEmail: vi.fn()
}))

describe('analyze-plan-adherence AI budget (CW-613)', () => {
  it('allows the call and its retries more than a minute, inside the task limit', async () => {
    generate.mockResolvedValue({ summary: 'ok' })
    const definition = analyzePlanAdherenceTask as any

    await definition.run({ workoutId: 'w1', plannedWorkoutId: 'p1' })

    const { timeoutMs } = generate.mock.calls[0]![3]
    expect(timeoutMs).toBe(180_000)
    expect(timeoutMs).toBeLessThan(definition.maxDuration * 1000)
  })
})

describe('plan adherence schema (CW-569)', () => {
  it('declares a length and an expected form for every deviation field', () => {
    const fields = adherenceSchema.properties.deviations.items.properties

    for (const field of Object.values(fields)) {
      expect(field).toMatchObject({ maxLength: expect.any(Number) })
      expect(field.description).toContain(`max ${field.maxLength} characters`)
    }
  })
})

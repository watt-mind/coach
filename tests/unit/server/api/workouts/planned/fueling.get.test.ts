import { expect, it, vi } from 'vitest'

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1', timezone: 'UTC', ftp: 250, weight: 70 }))
}))
vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => true)
}))
vi.mock('../../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({ currentCarbMax: 90, sodiumTarget: 750 }))
}))
vi.mock('../../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: 70 })) }
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async () => ({
        id: 'user-1',
        timezone: 'UTC',
        ftp: 250,
        weight: 70,
        nutritionTrackingEnabled: true
      }))
    },
    plannedWorkout: {
      findFirst: vi.fn(async () => ({
        id: 'p1',
        type: 'Ride',
        title: 'Ride',
        date: new Date('2026-06-01'),
        durationSec: 7200,
        workIntensity: 0.7,
        completed: false,
        completionStatus: 'SKIPPED'
      }))
    }
  }
}))

vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('getRouterParam', () => 'p1')

it('still answers with the fueling of a skipped workout', async () => {
  const handler = (await import('../../../../../../server/api/workouts/planned/[id]/fueling.get'))
    .default as any
  const { fuelingPlan } = await handler({ context: {} })
  expect(fuelingPlan.windows.length).toBeGreaterThan(0)
})

import { expect, it, vi } from 'vitest'
import { buildRacePlan } from '../../../../server/utils/race-plan'

const state = vi.hoisted(() => ({ streams: {} as any }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findMany: async () => [
        {
          id: 'w1',
          title: 'Run',
          date: new Date('2026-12-20T08:00:00Z'),
          type: 'Run',
          distanceMeters: 5000,
          durationSec: 1800,
          elapsedTimeSec: 1800
        }
      ]
    }
  }
}))
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    findSeriesByWorkoutIds: async () => new Map([['w1', state.streams]])
  }
}))
vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => null }
}))
vi.mock('../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: async () => ({ currentCarbMax: 60 })
}))
vi.mock('../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: async () => ({ value: 70 }) }
}))

it('does not count a jump of the GPS as distance that was run', async () => {
  state.streams = { time: [0, 899, 900, 901, 1800], distance: [0, 2497, 10000, 2503, 5000] }

  const plan = await buildRacePlan(
    { id: 'u1', timezone: 'UTC' },
    { type: 'Run', distance: 5, date: new Date('2027-01-10T00:00:00Z') } as any,
    new Date('2026-12-26T12:00:00Z')
  )

  expect(plan!.prediction!.middleSec).toBeGreaterThan(1700)
})

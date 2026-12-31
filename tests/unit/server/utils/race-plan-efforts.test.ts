import { describe, expect, it, vi } from 'vitest'
import { buildRacePlan } from '../../../../server/utils/race-plan'

const state = vi.hoisted(() => ({ streams: {} as any, run: {} as any }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    eventCourse: { findUnique: async () => null },
    workout: {
      findMany: async ({ where }: any) =>
        [
          {
            id: 'w1',
            title: 'Run',
            date: new Date('2026-12-20T08:00:00Z'),
            type: 'Run',
            distanceMeters: 5000,
            durationSec: 1800,
            elapsedTimeSec: 1800,
            ...state.run
          }
        ].filter(({ type }) =>
          (where.OR ?? [where]).some((clause: any) =>
            type.toLowerCase().includes(clause.type.contains.toLowerCase())
          )
        )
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

describe('a stored distance that counts a jump of the GPS', () => {
  const track = (seconds: number, meters: number, jumpM: number) => {
    const time = Array.from({ length: seconds / 10 + 1 }, (_, i) => i * 10)
    const distance = time.map((at) => (at * meters) / seconds + (at > seconds / 2 ? jumpM : 0))
    return { time, distance }
  }
  const planOf = (distance: number) =>
    buildRacePlan(
      { id: 'u1', timezone: 'UTC' },
      { type: 'Run', distance, date: new Date('2027-01-10T00:00:00Z') } as any,
      new Date('2026-12-26T12:00:00Z')
    )

  it('gives no prediction from a run that is too short without it', async () => {
    state.run = { distanceMeters: 6000, durationSec: 1500, elapsedTimeSec: 1500 }
    state.streams = track(1500, 4000, 2000)
    expect((await planOf(5))!.prediction).toBeNull()
  })

  it('does not take it for a long run', async () => {
    state.run = { distanceMeters: 26000, durationSec: 5400, elapsedTimeSec: 5400 }
    state.streams = track(5400, 15000, 11000)
    expect((await planOf(42.2))!.prediction!.shortLongestRunM).toBeCloseTo(15000, -2)
  })

  it('keeps the stored distance of a recording that is only shorter', async () => {
    state.run = { distanceMeters: 26000, durationSec: 9000, elapsedTimeSec: 9000 }
    state.streams = track(5400, 15000, 0)
    expect((await planOf(42.2))!.prediction!.shortLongestRunM).toBeNull()
  })
})

it('predicts no time for a wheelchair race from runs', async () => {
  state.run = {}
  state.streams = {}

  const plan = await buildRacePlan(
    { id: 'u1', timezone: 'UTC' },
    { type: 'WheelchairRun', distance: 10, date: new Date('2027-01-10T00:00:00Z') } as any,
    new Date('2026-12-26T12:00:00Z')
  )

  expect(plan).toMatchObject({ prediction: null, noPrediction: null, sections: [] })
})

it('predicts a road race from a recorded treadmill run', async () => {
  state.run = { type: 'Treadmill' }
  state.streams = {}
  const plan = await buildRacePlan(
    { id: 'u1', timezone: 'UTC' },
    { type: 'Run', distance: 5, date: new Date('2027-01-10') } as any,
    new Date('2026-12-26T12:00:00Z')
  )

  expect(plan?.prediction?.basis.workout?.id).toBe('w1')
})

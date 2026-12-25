import { afterAll, describe, expect, it, vi } from 'vitest'

const workout = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('readBody', async (event: any) => event.body)
  return {
    id: 'a',
    title: 'Ride',
    date: new Date('2026-12-25T04:00:00Z'),
    user: { name: 'Me', timezone: 'America/Los_Angeles' },
    streams: { lapSplits: [{ avgPower: 200 }] }
  }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'me' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: vi.fn(async () => [workout, { ...workout, id: 'b' }]) } }
}))
vi.mock('../../../../../server/utils/analyticsScope', () => ({
  assertWorkoutComparisonAccess: vi.fn(async (_userId: string, ids: string[]) => ids),
  getAccessibleWorkout: vi.fn(async () => workout)
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (record: any) => record),
  attachStreamsToWorkouts: vi.fn(async (records: any) => records),
  workoutStreamRepository: {
    findManyByWorkoutIds: vi.fn(async () => new Map([['a', { time: [0, 10], watts: [100, 200] }]]))
  }
}))

afterAll(() => vi.unstubAllGlobals())

describe('chart legend dates', () => {
  it.each([
    [
      'comparison streams',
      () => import('../../../../../server/api/analytics/workout-comparison/streams.post'),
      { comparison: { type: 'workouts', mode: 'stream', workoutIds: ['a', 'b'] } }
    ],
    [
      'comparison intervals',
      () => import('../../../../../server/api/analytics/workout-comparison/intervals.post'),
      { comparison: { type: 'workouts', mode: 'interval', workoutIds: ['a', 'b'] } }
    ],
    [
      'explorer intervals',
      () => import('../../../../../server/api/analytics/workout-explorer/intervals.post'),
      { analysis: { type: 'single_workout', mode: 'interval', workoutId: 'a' } }
    ]
  ])("are in the athlete's time zone: %s", async (_name, load, body) => {
    const { default: handler } = await load()

    const result = await (handler as any)({ body })

    expect(result.datasets[0].label).toMatch(/^Dec 24 · /)
  })
})

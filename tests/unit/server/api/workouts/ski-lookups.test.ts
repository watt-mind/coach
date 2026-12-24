import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { H3Event } from 'h3'

const mocks = vi.hoisted(() => ({ workouts: vi.fn(), workout: vi.fn(), profile: vi.fn() }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'athlete' } })
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findExtrasMetaByWorkoutIds: async () => new Map() },
  attachStreamsToWorkouts: async (records: unknown[]) => records
}))

const event = {} as H3Event

beforeAll(() => {
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('getQuery', () => ({ metricKey: 'calories' }))
  vi.stubGlobal('getRouterParam', () => 'id-1')
  vi.stubGlobal('prisma', {
    workout: { findFirst: mocks.workout, findMany: mocks.workouts },
    sportSettings: { findFirst: mocks.profile }
  })
  mocks.workouts.mockResolvedValue([])
})

describe('activity lookups of a skiing type (CW-1189)', () => {
  it.each([
    ['NordicSki', ['NordicSki', 'Ski']],
    ['Ride', ['Ride']]
  ])('reads the metric history of %s', async (type, types) => {
    mocks.workout.mockResolvedValue({ id: 'id-1', userId: 'athlete', type, date: new Date() })
    const { default: handler } =
      await import('../../../../../server/api/workouts/[id]/metric-history.get')

    await handler(event)

    expect(mocks.workouts.mock.lastCall![0].where.type).toEqual({ in: types })
  })

  it('detects the thresholds of a ski profile from older Ski workouts too', async () => {
    mocks.profile.mockResolvedValue({ id: 'id-1', types: ['NordicSki', 'RollerSki'] })
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')

    await handler(event)

    expect(mocks.workouts.mock.lastCall![0].where.type).toEqual({
      in: ['NordicSki', 'Ski', 'RollerSki']
    })
  })
})

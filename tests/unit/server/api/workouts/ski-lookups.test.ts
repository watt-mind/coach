import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { H3Event } from 'h3'

const mocks = vi.hoisted(() => ({
  workouts: vi.fn(),
  workout: vi.fn(),
  profile: vi.fn(),
  others: vi.fn().mockResolvedValue([])
}))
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
    sportSettings: { findFirst: mocks.profile, findMany: mocks.others }
  })
  mocks.workouts.mockResolvedValue([])
})

describe('activity lookups of a skiing type (CW-1189)', () => {
  it.each([
    ['NordicSki', ['NordicSki', 'Ski']],
    [
      'Ride',
      [
        'Ride',
        'VirtualRide',
        'GravelRide',
        'MountainBikeRide',
        'EBikeRide',
        'EMountainBikeRide',
        'TrackRide'
      ]
    ],
    [
      'GravelRide',
      [
        'Ride',
        'VirtualRide',
        'GravelRide',
        'MountainBikeRide',
        'EBikeRide',
        'EMountainBikeRide',
        'TrackRide'
      ]
    ],
    ['TrailRun', ['Run', 'TrailRun', 'VirtualRun']]
  ])('reads the metric history of %s', async (type, types) => {
    mocks.workout.mockResolvedValue({ id: 'id-1', userId: 'athlete', type, date: new Date() })
    const { default: handler } =
      await import('../../../../../server/api/workouts/[id]/metric-history.get')

    await handler(event)

    expect(mocks.workouts.mock.lastCall![0].where.type).toEqual({ in: types })
  })

  it('expands only plain sport profiles', async () => {
    mocks.profile.mockResolvedValue({ id: 'id-1', types: ['Run', 'GravelRide'] })
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')
    await handler(event)
    expect(mocks.workouts.mock.lastCall![0].where.type).toEqual({
      in: ['Run', 'TrailRun', 'VirtualRun', 'GravelRide']
    })
  })
  it('keeps indoor rides out of outdoor detection but includes explicitly configured types', async () => {
    mocks.profile.mockResolvedValue({ id: 'id-1', types: ['Ride', 'GravelRide'] })
    mocks.others.mockResolvedValueOnce([{ types: ['VirtualRide', 'GravelRide'] }])
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')
    await handler(event)
    const types = mocks.workouts.mock.lastCall![0].where.type.in
    expect(types).not.toContain('VirtualRide')
    expect(types).toEqual(expect.arrayContaining(['Ride', 'GravelRide', 'MountainBikeRide']))
    expect(mocks.others).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'athlete', id: { not: 'id-1' } })
      })
    )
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

describe('detected FTP of the general profile (CW-1406)', () => {
  const time = Array.from({ length: 1500 }, (_, i) => i)
  const workout = (type: string, watts: number) => ({
    id: type,
    type,
    durationSec: 1500,
    streams: { time, watts: time.map(() => watts) }
  })

  it.each([
    ['of all activities uses rides only', [], 190],
    ['for rides and runs uses rides only', ['Ride', 'Run'], 190],
    ['for runs uses runs', ['Run'], 285]
  ])('%s', async (_name, types, ftp) => {
    mocks.profile.mockResolvedValue({ id: 'id-1', types })
    mocks.workouts.mockResolvedValueOnce([workout('Run', 300), workout('Ride', 200)])
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')
    expect((await handler(event)).detections.ftp.newValue).toBe(ftp)
  })
})

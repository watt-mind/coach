import { activityTypeKey } from '../../../../../shared/activity-type-spellings'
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
    // FIT files name the same sport `Cycling` or `Running`
    ['Ride', ['Ride', 'Cycling', 'VirtualRide', 'GravelRide', 'EBikeRide', 'E_biking']],
    ['Cycling', ['Ride', 'Cycling', 'MountainBikeRide']],
    ['GravelRide', ['Ride', 'GravelRide', 'TrackRide']],
    ['TrailRun', ['Run', 'Running', 'TrailRun', 'Trailrunning', 'VirtualRun']],
    ['Running', ['Running', 'Run', 'TrailRun']]
  ])('reads the metric history of %s', async (type, types) => {
    mocks.workout.mockResolvedValue({ id: 'id-1', userId: 'athlete', type, date: new Date() })
    const { default: handler } =
      await import('../../../../../server/api/workouts/[id]/metric-history.get')

    await handler(event)

    const found = mocks.workouts.mock.lastCall![0].where.type.in
    expect(found).toEqual(expect.arrayContaining(types))
    // No other sport, in whatever spelling
    if (type === 'NordicSki') {
      expect(new Set(found.map(activityTypeKey))).toEqual(new Set(types.map(activityTypeKey)))
    }
    expect(new Set(found).size).toBe(found.length)
  })

  it('expands only plain sport profiles', async () => {
    mocks.profile.mockResolvedValue({ id: 'id-1', types: ['Run', 'GravelRide'] })
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')
    await handler(event)
    const found = mocks.workouts.mock.lastCall![0].where.type.in
    expect(found).toEqual(
      expect.arrayContaining(['Run', 'Running', 'TrailRun', 'VirtualRun', 'GravelRide'])
    )
    expect(found).not.toContain('Ride')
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

    const found = mocks.workouts.mock.lastCall![0].where.type.in
    expect(found).toEqual(expect.arrayContaining(['NordicSki', 'Ski', 'RollerSki']))
    expect(new Set(found.map(activityTypeKey))).toEqual(new Set(['nordicski', 'ski', 'rollerski']))
  })
})

describe('activities under the name of their file (CW-1435)', () => {
  it('looks for the runs and swims of a profile under every stored name', async () => {
    mocks.profile.mockResolvedValue({ id: 'id-1', types: ['Run', 'Swim'] })
    mocks.others.mockResolvedValueOnce([{ types: ['TrailRun'] }])
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')

    await handler(event)

    const types = mocks.workouts.mock.lastCall![0].where.type.in
    expect(types).toEqual(expect.arrayContaining(['Run', 'Running', 'Swim', 'Swimming']))
    expect(types).not.toContain('TrailRun')
    expect(types).not.toContain('Trailrunning')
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

describe('thresholds detected from workouts', () => {
  const detect = async (streams: Record<string, number[]>, profile: object, summary = {}) => {
    mocks.profile.mockResolvedValue({ id: 'id-1', types: ['Ride', 'Run'], ...profile })
    mocks.workouts.mockResolvedValueOnce([
      { id: 'w1', type: 'Run', durationSec: 3600, streams, ...summary }
    ])
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')
    return (await handler(event)).detections
  }
  const hour = Array.from({ length: 3600 }, (_, i) => i)
  // One minute at each end of 20 minutes, with nothing recorded in between
  const gappy = [...hour.slice(0, 60), ...hour.slice(1141, 1201)]

  it('ignores a whole race when detecting FTP for a multisport profile', async () => {
    const { ftp } = await detect(
      { time: hour, watts: hour.map(() => 300) },
      { types: ['Triathlon'], ftp: 200 },
      { type: 'Triathlon' }
    )
    expect(ftp.available).toBe(false)
  })

  it('leaves whole swimruns out of profile pace detection', async () => {
    const { thresholdPace } = await detect(
      { time: hour, velocity: hour.map(() => 4) },
      { thresholdPace: 3 },
      { type: 'Swimrun' }
    )
    expect(thresholdPace.available).toBe(false)
  })

  it('does not take two minutes of power for a 20-minute test', async () => {
    const { ftp } = await detect(
      { time: gappy, watts: gappy.map(() => 300) },
      { ftp: 200 },
      {
        type: 'Ride'
      }
    )
    expect(ftp.detected).toBe(false)
  })

  it('does not take two minutes of heart rate for a 20-minute test', async () => {
    const { lthr } = await detect({ time: gappy, heartrate: gappy.map(() => 180) }, { lthr: 150 })
    expect(lthr.available).toBe(false)
  })

  it.each([255, 220])('ignores a single %i bpm of the strap', async (artifact) => {
    const heartrate = hour.map((t) => (t === 1800 ? artifact : 150))
    const { maxHr } = await detect({ time: hour, heartrate }, { maxHr: 190 })
    expect(maxHr).toMatchObject({ newValue: 150, detected: false })
  })

  it('ignores an impossible maximum of a workout without a recording', async () => {
    const { maxHr } = await detect({}, { maxHr: 190 }, { maxHr: 255 })
    expect(maxHr.available).toBe(false)
  })

  it('still finds a real 40-minute pace and 20-minute heart rate', async () => {
    const { thresholdPace, lthr } = await detect(
      { time: hour, velocity: hour.map(() => 4), heartrate: hour.map(() => 180) },
      { thresholdPace: 3.5, lthr: 160 }
    )
    expect(thresholdPace).toMatchObject({ newValue: 4, detected: true })
    expect(lthr).toMatchObject({ newValue: 171, detected: true })
  })

  it('lets other requests in between the activities', async () => {
    let otherRequestRan = false
    let ranBeforeSecond = false
    const activity = (id: string, onRead: () => void) => ({
      id,
      type: 'Ride',
      durationSec: 60,
      get streams() {
        onRead()
        return { time: [0, 1], watts: [100, 100] }
      }
    })
    mocks.profile.mockResolvedValue({ id: 'id-1', types: ['Ride'] })
    mocks.workouts.mockResolvedValueOnce([
      activity('first', () => setImmediate(() => (otherRequestRan = true))),
      activity('second', () => (ranBeforeSecond = otherRequestRan))
    ])
    const { default: handler } =
      await import('../../../../../server/api/profile/sport-settings/[id]/detect-from-workouts.post')
    await handler(event)

    expect(ranBeforeSecond).toBe(true)
  })
})

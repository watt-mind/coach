import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadRaceSessions, markRaces } from '../../../../../server/utils/nutrition/race-sessions'

const { prisma } = vi.hoisted(() => ({
  prisma: {
    event: { findMany: vi.fn() },
    plannedWorkout: { findMany: vi.fn() },
    workout: { findMany: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))

const DAY = new Date('2026-07-21T00:00:00Z')
const HOUR = 3600

const race = (extra: object = {}) => ({
  id: 'race',
  title: 'City Marathon',
  type: 'Run',
  subType: 'Marathon',
  source: null,
  externalId: null,
  date: DAY,
  endDate: null,
  startTime: '08:00',
  distance: 42.2,
  expectedDuration: 4,
  ...extra
})
const imported = { source: 'intervals', externalId: '77' }

async function sessions(options: { events?: any[]; planned?: any[]; recorded?: any[] }) {
  prisma.event.findMany.mockResolvedValue(options.events ?? [race()])
  prisma.plannedWorkout.findMany.mockResolvedValue(
    (options.planned ?? []).map((plan) => ({
      externalId: null,
      date: DAY,
      completionStatus: 'PENDING',
      ...plan
    }))
  )
  prisma.workout.findMany.mockResolvedValue(
    (options.recorded ?? []).map((workout) => ({
      date: new Date('2026-07-21T08:00:00Z'),
      ...workout
    }))
  )
  return loadRaceSessions('user-1', DAY, DAY, 'UTC')
}

describe('loadRaceSessions', () => {
  beforeEach(() => vi.clearAllMocks())

  it('gives a race without a workout the shape of a planned session', async () => {
    expect(await sessions({})).toEqual([
      expect.objectContaining({
        id: 'race',
        title: 'City Marathon',
        date: DAY,
        startTime: '08:00',
        durationSec: 4 * HOUR,
        completed: false
      })
    ])
  })

  it.each([
    ['its imported workout', { externalId: '77', type: 'Ride', durationSec: 60 }],
    ['its imported workout that was skipped', { externalId: '77', completionStatus: 'SKIPPED' }],
    [
      'its imported workout on another day',
      { externalId: '77', date: new Date('2026-07-22T00:00:00Z') }
    ],
    ['a planned session of about that length', { type: 'Run', durationSec: 3 * HOUR }],
    ['a planned session without a length', { type: 'Run', durationSec: null }]
  ])('leaves out a race with %s', async (_name, plan) => {
    expect(await sessions({ events: [race(imported)], planned: [plan] })).toEqual([])
  })

  it.each([
    ['a warm-up', { type: 'Run', durationSec: 1200 }],
    ['another sport', { type: 'Ride', durationSec: 4 * HOUR }],
    ['a coach note', { type: 'Run', category: 'Note', durationSec: null }],
    ['a rest day', { type: 'Rest', durationSec: null }],
    ['a skipped session', { type: 'Run', durationSec: 4 * HOUR, completionStatus: 'SKIPPED' }]
  ])('keeps a race next to %s', async (_name, plan) => {
    expect(await sessions({ planned: [plan] })).toHaveLength(1)
  })

  it.each([
    ['recorded', [{ type: 'Run', durationSec: 3.8 * HOUR }]],
    ['given up early', [{ type: 'Run', durationSec: HOUR }]],
    [
      'recorded without a time',
      [{ type: 'Run', durationSec: 4 * HOUR, date: DAY, externalId: 'manual-1753056000000' }]
    ]
  ])('leaves out a race that was %s', async (_name, recorded) => {
    expect(await sessions({ recorded })).toEqual([])
  })

  it('counts an aquathlon once when the watch records it as a single session', async () => {
    const events = [race({ type: 'Triathlon', subType: 'Aquathlon' })]
    expect(
      await sessions({ events, recorded: [{ type: 'Aquathlon', durationSec: 4 * HOUR }] })
    ).toEqual([])
  })

  it('leaves out a triathlon whose legs were recorded or planned, but not one after a warm-up', async () => {
    const events = [race({ type: 'Triathlon', subType: null, startTime: null })]
    const legs = [
      { type: 'Swim', durationSec: 0.5 * HOUR },
      { type: 'Ride', durationSec: 2 * HOUR },
      { type: 'Run', durationSec: HOUR }
    ]
    expect(await sessions({ events, recorded: legs })).toEqual([])
    expect(await sessions({ events, recorded: legs.slice(0, 1) })).toHaveLength(1)
    const planned = legs.map((leg) => ({ ...leg, durationSec: 1.2 * HOUR }))
    expect(await sessions({ events, planned })).toEqual([])
    expect(await sessions({ events, planned: planned.slice(0, 1) })).toHaveLength(1)

    const warmUp = { type: 'Run', durationSec: 900, date: new Date('2026-07-21T07:20:00Z') }
    expect(await sessions({ recorded: [warmUp] })).toHaveLength(1)
  })

  it('leaves out events over several days and those that are no endurance race', async () => {
    const endDate = new Date('2026-07-23T00:00:00Z')
    const events = [race({ endDate }), race({ type: 'Other', subType: null })]
    expect(await sessions({ events })).toEqual([])
  })

  it('counts a race once that is saved twice', async () => {
    const events = [race(), race({ id: 'catalog', date: new Date('2026-07-21T12:00:00Z') })]
    expect(await sessions({ events })).toHaveLength(1)
  })

  it('keeps two races of one day that are run at different times', async () => {
    const short = { expectedDuration: 1 }
    const ride = race({ id: 'ride', type: 'Ride', subType: null, startTime: '17:00' })
    const events = [race(short), { ...ride, expectedDuration: 2 }]
    expect((await sessions({ events })).map(({ id }) => id)).toEqual(['race', 'ride'])
    expect(await sessions({ events: [race(short), { ...ride, startTime: null }] })).toHaveLength(2)
    expect(await sessions({ events: [race(), { ...ride, startTime: '09:00' }] })).toHaveLength(1)
  })

  it('keeps the evening race once the morning race of its sport is planned or recorded', async () => {
    const morning = race({ expectedDuration: 1 })
    const evening = race({ id: 'evening', startTime: '17:00', expectedDuration: 1 })
    const recorded = [{ type: 'Run', durationSec: HOUR }]
    const ids = async (options: Parameters<typeof sessions>[0]) =>
      (await sessions(options)).map(({ id }) => id)
    expect(await ids({ events: [morning, evening], recorded })).toEqual(['evening'])
    const planned = [{ externalId: '77', type: 'Run', durationSec: HOUR }]
    const events = [{ ...morning, ...imported }, evening]
    expect(await ids({ events, planned })).toEqual(['evening'])
  })

  it('keeps a race after a warm-up that ended before its start', async () => {
    const warmUp = { type: 'Run', durationSec: 240, date: new Date('2026-07-21T07:55:00Z') }
    expect(await sessions({ recorded: [warmUp] })).toHaveLength(1)
  })

  it.each(['Workout', 'Other', 'Race', 'Event', null])(
    'counts a handcycle race once with a generic %s session',
    async (type) => {
      const events = [race({ type: 'Handcycle', subType: null })]
      const generic = [{ type, durationSec: 4 * HOUR }]
      expect(await sessions({ events, recorded: generic })).toEqual([])
      expect(await sessions({ events, planned: generic })).toEqual([])
    }
  )

  it('counts an untimed planned or recorded session for one of two races only', async () => {
    const events = [
      race({ expectedDuration: 1 }),
      race({ id: 'evening', startTime: '17:00', expectedDuration: 1 })
    ]
    const run = { type: 'Run', durationSec: HOUR }
    expect(await sessions({ events, planned: [run] })).toHaveLength(1)
    expect(await sessions({ events, planned: [run, { ...run }] })).toEqual([])
    const untimed = { ...run, date: DAY, externalId: 'manual-1753056000000' }
    expect(await sessions({ events, recorded: [untimed] })).toHaveLength(1)
  })

  it('matches a planned session with a start time to the race at that time', async () => {
    const events = [
      race({ expectedDuration: 1 }),
      race({ id: 'evening', startTime: '17:00', expectedDuration: 1 })
    ]
    const planned = [{ type: 'Run', durationSec: HOUR, startTime: '17:00' }]
    expect((await sessions({ events, planned })).map(({ id }) => id)).toEqual(['race'])
  })

  it('keeps an evening race next to an unrelated run of the morning', async () => {
    const events = [race({ startTime: '18:00', expectedDuration: 1 })]
    const run = { type: 'Run', durationSec: 0.5 * HOUR }
    expect(await sessions({ events, planned: [{ ...run, startTime: '07:00' }] })).toHaveLength(1)
    const recorded = [{ ...run, date: new Date('2026-07-21T07:00:00Z') }]
    expect(await sessions({ events, recorded })).toHaveLength(1)
  })

  it('knows that a device recording at midnight UTC has that time', async () => {
    const events = [race({ type: 'Ride', subType: null, startTime: '15:00', expectedDuration: 1 })]
    prisma.event.findMany.mockResolvedValue(events)
    prisma.plannedWorkout.findMany.mockResolvedValue([])
    // 16:00 in Los Angeles, when the race is over
    prisma.workout.findMany.mockResolvedValue([
      { type: 'Ride', durationSec: HOUR, date: new Date('2026-12-21T00:00:00Z'), externalId: '9' }
    ])
    events[0]!.date = new Date('2026-12-20T00:00:00Z')
    const day = events[0]!.date
    expect(await loadRaceSessions('user-1', day, day, 'America/Los_Angeles')).toHaveLength(1)
  })

  it('keeps a race after a long warm-up that was over before its start', async () => {
    const events = [race({ expectedDuration: 0.5 })]
    const warmUp = { type: 'Run', durationSec: 1200, date: new Date('2026-07-21T07:30:00Z') }
    expect(await sessions({ events, recorded: [warmUp] })).toHaveLength(1)
  })

  it('takes a session without a length at the start of the race for the race', async () => {
    const plan = { type: 'Run', durationSec: null, startTime: '08:00' }
    expect(await sessions({ planned: [plan] })).toEqual([])
    expect(await sessions({ planned: [{ ...plan, startTime: '07:55' }] })).toEqual([])
    expect(await sessions({ planned: [{ ...plan, startTime: '06:00' }] })).toHaveLength(1)
    expect(await sessions({ planned: [{ ...plan, startTime: '18:00' }] })).toHaveLength(1)
  })

  it('knows a handcycle race by its recording, and no other sport for it', async () => {
    const events = [race({ type: 'Handcycle', subType: null })]
    expect(await sessions({ events })).toHaveLength(1)
    const recording = (type: string) => [{ type, durationSec: 4 * HOUR }]
    expect(await sessions({ events, recorded: recording('Handcycle') })).toEqual([])
    expect(await sessions({ events, recorded: recording('Wheelchair') })).toHaveLength(1)
    expect(await sessions({ events, recorded: recording('Ride') })).toHaveLength(1)
    const ride = [race({ type: 'Ride', subType: null })]
    expect(await sessions({ events: ride, recorded: recording('Handcycle') })).toHaveLength(1)
  })

  it('keeps a handcycle race next to an ordinary ride', async () => {
    const events = [race({ type: 'Handcycle', subType: null, expectedDuration: 2 })]
    const ride = { type: 'Ride', durationSec: HOUR }
    expect(await sessions({ events, recorded: [ride] })).toHaveLength(1)
    expect(await sessions({ events, planned: [ride] })).toHaveLength(1)
  })

  it('plans the day without the race when it cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    prisma.event.findMany.mockRejectedValue(new Error('down'))
    expect(await loadRaceSessions('user-1', DAY, DAY, 'UTC')).toEqual([])
  })
})

describe('markRaces', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['a planned session of its length', {}, { type: 'Run', durationSec: 4 * HOUR }],
    ['its imported workout', imported, { externalId: '77', type: 'Run' }]
  ])('marks %s as the race', async (_name, event, plan) => {
    const races = await sessions({ events: [race(event)], planned: [{ id: 'plan', ...plan }] })
    const workouts = [{ id: 'plan' }, { id: 'done', plannedWorkoutId: 'plan' }, { id: 'other' }]
    expect(markRaces(workouts, races)).toEqual([
      { id: 'plan', isRace: true },
      { id: 'done', plannedWorkoutId: 'plan', isRace: true },
      { id: 'other' }
    ])
  })

  const markedIds = (races: any[], ids: string[]) =>
    markRaces(
      ids.map((id): any => ({ id })),
      races
    ).filter((workout) => workout.isRace)

  it('does not mark the warm-up next to a planned race', async () => {
    const planned = [
      { id: 'warm-up', type: 'Run', durationSec: 1200 },
      { id: 'plan', type: 'Run', durationSec: 4 * HOUR }
    ]
    expect(markedIds(await sessions({ planned }), ['warm-up', 'plan'])).toEqual([
      { id: 'plan', isRace: true }
    ])
  })

  it('marks every leg of a triathlon, with the length of the whole race', async () => {
    const events = [race({ type: 'Triathlon', subType: null, expectedDuration: 5 })]
    const planned = [
      { id: 'swim', type: 'Swim', durationSec: 0.6 * HOUR },
      { id: 'bike', type: 'Ride', durationSec: 2.7 * HOUR },
      { id: 'run', type: 'Run', durationSec: 1.7 * HOUR }
    ]
    expect(markedIds(await sessions({ events, planned }), ['swim', 'bike', 'run'])).toEqual(
      ['swim', 'bike', 'run'].map((id) => ({ id, isRace: true, raceDurationSec: 5 * HOUR }))
    )
  })

  it('takes a cool-down from the finish on as no part of the race', async () => {
    const events = [race({ expectedDuration: 1 })]
    const coolDown = { type: 'Run', durationSec: 600, date: new Date('2026-07-21T09:00:00Z') }
    expect(await sessions({ events, recorded: [coolDown] })).toHaveLength(1)
  })
})

it.each(['Handcycle', 'Wheelchair'])(
  'fuels a %s race without offering a ride or run plan',
  async (type) => {
    const events = [race({ type, subType: null })]
    expect(await sessions({ events })).toMatchObject([
      { type, isRace: true, fuelingStrategy: 'HIGH_CARB' }
    ])
    expect(await sessions({ events, planned: [{ type, durationSec: 4 * HOUR }] })).toEqual([])
  }
)

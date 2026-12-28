import { describe, expect, it } from 'vitest'
import { buildWatchWorkout } from '../../../../server/utils/watch-workout'
import { mapSportToGarmin } from '../../../../server/utils/garmin-push'
import { normalizeGarminActivityType } from '../../../../server/utils/activity-mapping'

const settings = {
  liveUserFtp: 200,
  liveSportSettings: {
    ftp: 200,
    lthr: 170,
    maxHr: 190,
    hrZones: [
      { min: 100, max: 130 },
      { min: 131, max: 150 }
    ],
    powerZones: [],
    paceZones: []
  }
}

const planned = (type: string, steps: any[] | null, extra: Record<string, unknown> = {}) =>
  buildWatchWorkout(
    {
      id: 'planned-1',
      date: new Date('2026-06-01T00:00:00.000Z'),
      title: 'Session',
      type,
      durationSec: 3600,
      structuredWorkout: steps && { steps },
      ...extra
    },
    settings
  )!

const step = (type: string, extra: Record<string, unknown> = {}) => ({
  type,
  durationSeconds: 300,
  ...extra
})

describe('planned workouts for the watch', () => {
  it('keeps repeats and takes the warm-up and the cool-down out of the blocks', () => {
    const workout = planned('Ride', [
      step('Warmup', { name: 'Easy' }),
      {
        reps: 4,
        steps: [
          step('Active', { power: { value: 0.95, units: '%' } }),
          step('Rest', { power: { range: { start: 0.5, end: 0.6 }, units: '%' } })
        ]
      },
      step('Cooldown')
    ])

    expect(workout).toMatchObject({ activity: 'cycling', indoor: false, date: '2026-06-01' })
    expect(workout.warmup).toMatchObject({ name: 'Easy', goal: { type: 'time', value: 300 } })
    expect(workout.cooldown).toMatchObject({ goal: { type: 'time', value: 300 } })
    expect(workout.blocks).toHaveLength(1)
    expect(workout.blocks[0]).toMatchObject({
      iterations: 4,
      steps: [
        { purpose: 'work', targets: [{ metric: 'power', low: 181, high: 200 }] },
        { purpose: 'recovery', targets: [{ metric: 'power', low: 100, high: 120 }] }
      ]
    })
  })

  it('writes out a repeat that contains another one', () => {
    const workout = planned('Run', [
      { reps: 2, steps: [{ reps: 3, steps: [step('Active'), step('Rest')] }, step('Rest')] }
    ])

    expect(workout.blocks.map((block) => [block.iterations, block.steps.length])).toEqual([
      [3, 2],
      [1, 1],
      [3, 2],
      [1, 1]
    ])
  })

  it('collects steps that run once in one block and repeats a single step', () => {
    const workout = planned('Run', [step('Active'), step('Rest'), step('Active', { reps: 5 })])

    expect(workout.blocks.map((block) => [block.iterations, block.steps.length])).toEqual([
      [1, 2],
      [5, 1]
    ])
  })

  it('keeps a lone warm-up as the workout', () => {
    const workout = planned('Run', [step('Warmup')])
    expect(workout.warmup).toBeNull()
    expect(workout.blocks).toHaveLength(1)
  })

  it('puts the target that the step names first', () => {
    const both = {
      power: { value: 0.8, units: '%' },
      heartRate: { value: 2, units: 'hr_zone' }
    }
    const metrics = (extra: object) =>
      planned('Ride', [step('Active', { ...both, ...extra })]).blocks[0]!.steps[0]!.targets.map(
        (target) => target.metric
      )

    expect(metrics({})).toEqual(['power', 'heartRate'])
    expect(metrics({ primaryTarget: 'heartRate' })).toEqual(['heartRate', 'power'])
  })

  it('gives a pace in m/s, and distances as distances', () => {
    const workout = planned('Run', [
      { type: 'Active', distance: 1000, pace: { value: 5, units: '/km' } }
    ])
    expect(workout.blocks[0]!.steps[0]).toMatchObject({
      goal: { type: 'distance', value: 1000 },
      targets: [{ metric: 'speed', low: 3.233, high: 3.433 }]
    })
  })

  it('gives a rest that is part of a step a step of its own', () => {
    const { blocks } = planned('Swim', [
      { type: 'Active', reps: 4, distance: 100, durationSeconds: 90, restSeconds: 20 }
    ])
    expect(blocks).toMatchObject([
      {
        iterations: 4,
        steps: [
          { purpose: 'work', goal: { type: 'distance', value: 100 } },
          { purpose: 'recovery', goal: { type: 'time', value: 20 } }
        ]
      }
    ])
  })

  it('keeps a target that starts at zero, such as zone 1', () => {
    const { blocks } = planned('Ride', [
      step('Active', { power: { range: { start: 0, end: 0.55 }, units: '%' }, cadence: 90 })
    ])
    expect(blocks[0]!.steps[0]!.targets[0]).toEqual({ metric: 'power', low: 1, high: 110 })
  })

  it('names the effort only when the watch has nothing else to follow', () => {
    const name = (extra: object) =>
      planned('Run', [step('Active', { name: 'Tempo', rpe: 7, ...extra })]).blocks[0]!.steps[0]!
        .name

    expect(name({})).toBe('Tempo · RPE 7')
    expect(name({ heartRate: { value: 150, units: 'bpm' } })).toBe('Tempo')
  })

  it('sends workouts without usable steps with their whole length', () => {
    const unreadable = [step('Active', { pace: { value: 5, units: 'furlongs' } })]
    expect(planned('WeightTraining', unreadable).blocks[0]?.steps[0]?.targets).toEqual([])
    const steps = null
    expect(planned('WeightTraining', steps)).toMatchObject({
      activity: 'strength',
      goal: { type: 'time', value: 3600 },
      blocks: []
    })
  })

  it('leaves out rest days and notes', () => {
    expect(planned('Rest', null)).toBeNull()
    expect(planned('Ride', null, { category: 'Note' })).toBeNull()
  })

  it('changes the revision with the content only', () => {
    const first = planned('Run', [step('Active')])
    expect(planned('Run', [step('Active')], { description: 'New text' }).revision).toBe(
      first.revision
    )
    expect(planned('Run', [step('Active', { durationSeconds: 60 })]).revision).not.toBe(
      first.revision
    )
  })
})

describe('virtual skiing on the watch (CW-1435)', () => {
  it('is not sent as a ride', () => {
    expect(planned('VirtualSki', null)).toMatchObject({ activity: 'other', indoor: true })
  })
})

it('sends a Gym session to the watch as strength, and reads Pilates from Garmin', () => {
  expect(mapSportToGarmin('Gym')).toBe('STRENGTH_TRAINING')
  expect(normalizeGarminActivityType('PILATES')).toBe('Pilates')
})

it('preserves an open-water location', () =>
  expect(planned('OpenWaterSwim', null).openWater).toBe(true))
it('keeps intervals even without pace and uses a live threshold when known', () => {
  const steps = [step('Active', { pace: { value: 0.8, units: '%pace' } }), step('Rest')]
  expect(planned('Run', steps).blocks[0]?.steps).toHaveLength(2)
  const workout = buildWatchWorkout(
    { id: 'run', title: 'Run', type: 'Run', date: new Date(), structuredWorkout: { steps } },
    { liveSportSettings: { thresholdPace: 4 } }
  )
  expect(workout?.blocks[0]?.steps[0]?.targets[0]?.low).toBeCloseTo(3.104)
})
it('progresses through descending ramps without losing seconds', () => {
  const steps = planned('Ride', [
    step('Active', {
      durationSeconds: 301,
      power: { units: '%', ramp: true, range: { start: 1, end: 0.5 } }
    })
  ]).blocks[0]!.steps
  expect(steps.reduce((n, s) => n + s.goal.value, 0)).toBe(301)
  expect(steps[0]!.targets[0]!.low).toBeGreaterThan(steps.at(-1)!.targets[0]!.low)
})
it('leaves a ramped warm-up whole', () => {
  const ramp = { power: { units: '%', ramp: true, range: { start: 0.5, end: 0.8 } } }
  const workout = planned('Ride', [step('Warmup', ramp), step('Active', {})])
  expect(workout.warmup?.goal).toEqual(
    planned('Ride', [step('Warmup', {}), step('Active', {})]).warmup?.goal
  )
  expect(workout.blocks[0]?.steps).toHaveLength(1)
})
it('takes the live pace zones when the workout stored none', () => {
  const steps = [step('Active', { pace: { value: 2, units: 'pace_zone' } }), step('Rest')]
  const workout = buildWatchWorkout(
    {
      id: 'run',
      title: 'Run',
      type: 'Run',
      date: new Date(),
      structuredWorkout: { steps, zoneProfileSnapshot: { pace: { ranges: [] } } }
    },
    {
      liveSportSettings: {
        thresholdPace: 4,
        paceZones: [
          { name: 'Z1', min: 2, max: 3 },
          { name: 'Z2', min: 3, max: 3.5 }
        ]
      }
    }
  )
  expect(workout?.blocks[0]?.steps[0]?.targets[0]?.metric).toBe('speed')
})

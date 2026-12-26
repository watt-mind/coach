import { describe, expect, it } from 'vitest'
import {
  serializeCanonicalForProvider,
  type WorkoutExportDestination
} from '../../../../server/utils/canonical-workout-serializer'
import { computeStructuredWorkoutMetrics } from '../../../../server/utils/structured-workout-persistence'
import { expandWallRests } from '../../../../shared/planned-wall-rests'
import { flattenWorkoutSteps } from '../../../../app/utils/workout-analytics'

const DESTINATIONS: WorkoutExportDestination[] = [
  'intervals',
  'garmin',
  'rouvy',
  'zwo',
  'fit',
  'mrc',
  'erg'
]

/** Warm-up, a repeat with an open rest, and an open cool-down. */
const session = (target: Record<string, unknown>) => ({
  steps: [
    { type: 'Warmup', name: 'Warm', durationSeconds: 600, ...target },
    {
      reps: 3,
      steps: [
        { type: 'Active', name: 'Work', durationSeconds: 60, ...target },
        { type: 'Rest', name: 'Rest', durationSeconds: 120 }
      ]
    },
    { type: 'Cooldown', name: 'Cool', durationSeconds: 300 }
  ]
})

const ride = session({ power: { value: 0.7, units: '%' } })
const run = session({ power: { value: 0.7, units: '%' } })
// Swim targets are not sent to Garmin, so this swim is planned by time only.
const swim = session({})
const strength = {
  blocks: [{ title: 'Main', steps: [{ name: 'Squat', prescriptionMode: 'reps' }] }],
  exercises: [{ name: 'Squat', sets: 3, reps: '8' }]
}

function send(destination: WorkoutExportDestination, type: string, structure: unknown) {
  return serializeCanonicalForProvider({
    destination,
    type,
    title: 'Session',
    description: '',
    ftp: 250,
    structure
  }) as any
}

describe('every destination by sport', () => {
  it.each(['intervals', 'garmin', 'rouvy', 'zwo', 'fit'] as const)(
    'sends a ride with open rests to %s',
    (destination) => {
      expect(() => send(destination, 'Ride', ride)).not.toThrow()
    }
  )

  it.each(['mrc', 'erg'] as const)('names the open step that %s cannot hold', (destination) => {
    expect(() => send(destination, 'Ride', ride)).toThrow(/The step "Rest" has no power target/)
  })

  it('writes open steps as FreeRide and as Garmin OPEN steps', () => {
    expect(send('zwo', 'Ride', ride).match(/<FreeRide/g)).toHaveLength(4)
    const garmin = send('garmin', 'Ride', ride).segments[0].steps
    expect(garmin[1].steps[1]).toMatchObject({ targetType: 'OPEN', durationValue: 120 })
  })

  it.each(['rouvy', 'zwo', 'mrc', 'erg'] as const)('refuses a run and a swim for %s', (dest) => {
    for (const [type, structure] of [
      ['Run', run],
      ['Swim', swim],
      ['TrailRun', { steps: [{ type: 'Rest', durationSeconds: 120 }] }]
    ] as const) {
      expect(() => send(dest, type, structure)).toThrow(/take rides only/)
    }
  })

  it.each(['intervals', 'garmin', 'fit'] as const)('sends a run and a swim to %s', (dest) => {
    expect(() => send(dest, 'Run', run)).not.toThrow()
    expect(() => send(dest, 'Swim', swim)).not.toThrow()
  })

  it('sends strength exercises to Intervals.icu only', () => {
    expect(send('intervals', 'WeightTraining', strength)).toContain('Squat')
    expect(() => send('garmin', 'WeightTraining', strength)).toThrow(/cannot be sent to Garmin yet/)
    expect(() => send('rouvy', 'WeightTraining', strength)).toThrow(/take rides only/)
    for (const destination of ['zwo', 'fit', 'mrc', 'erg'] as const) {
      expect(() => send(destination, 'WeightTraining', strength)).toThrow(/list of exercises/)
    }
  })

  it.each(DESTINATIONS)('never sends a workout without a step to %s', (destination) => {
    expect(() => send(destination, 'Ride', { steps: [] })).toThrow(/no steps/)
  })
})

describe('rests at the wall', () => {
  const rep = {
    type: 'Active',
    name: 'Swim',
    distance: 100,
    durationSeconds: 100,
    pace: { value: 1, units: 'm/s' },
    reps: 6
  }
  const structure = { steps: [{ ...rep, restSeconds: 20 }] }
  const metrics = (value: any) =>
    computeStructuredWorkoutMetrics(value, {
      refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 1 },
      fallbackOrder: ['pace'],
      workoutType: 'Swim'
    })

  it('counts them in the totals and the load', () => {
    expect(metrics(structure).durationSec).toBe(720)
    expect(metrics({ steps: [{ ...rep, sendoffSeconds: 120 }] }).durationSec).toBe(720)
    expect(metrics({ steps: [{ ...rep, restSeconds: 60 }] }).tss).toBeGreaterThan(
      metrics({ steps: [rep] }).tss
    )
  })

  it('writes them to the view, Intervals.icu, FIT and Garmin', () => {
    expect(flattenWorkoutSteps(structure.steps)).toHaveLength(12)
    expect(send('intervals', 'Swim', structure)).toMatch(/6x\n {2}- .*\n {2}- Rest 20s/)
    const { pace: _pace, ...open } = rep
    const [repeat] = send('garmin', 'Swim', { steps: [{ ...open, restSeconds: 20 }] }).segments[0]
      .steps
    expect(repeat.repeatValue).toBe(6)
    expect(repeat.steps[1]).toMatchObject({ intensity: 'REST', durationValue: 20 })
    const plain = send('fit', 'Swim', { steps: [rep] }) as Uint8Array
    expect((send('fit', 'Swim', structure) as Uint8Array).length).toBeGreaterThan(plain.length)
  })

  it('adds no second rest, and restSeconds wins over the send-off', () => {
    const steps = [
      { type: 'Active', durationSeconds: 100, restSeconds: 15, sendoffSeconds: 150 },
      { type: 'Active', durationSeconds: 100, restSeconds: 20 },
      { type: 'Rest', durationSeconds: 60 }
    ]
    const once = expandWallRests(steps)
    expect(once.map((step) => step.durationSeconds)).toEqual([100, 15, 100, 60])
    expect(expandWallRests(once)).toEqual(once)
    expect(steps[0]).toHaveProperty('restSeconds', 15)
  })
})

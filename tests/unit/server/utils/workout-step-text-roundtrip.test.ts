import { describe, expect, it } from 'vitest'
import { serializeCanonicalForIntervals } from '../../../../server/utils/canonical-workout-serializer'
import { normalizeStructuredWorkoutForPersistence } from '../../../../server/utils/structured-workout-persistence'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'
import { expandWallRests } from '../../../../shared/planned-wall-rests'
import { resolveWorkoutTargeting } from '../../../../trigger/utils/workout-targeting'

const parse = (text: string, workoutType: string): any[] =>
  WorkoutParser.parseIntervalsICU(text, { workoutType })
const unread = (text: string, workoutType: string) =>
  WorkoutParser.findUnreadIntervalLines(text, { workoutType })

const profile = { ftp: 250, lthr: 170, maxHr: 190 }
const sportOf = (type: string) => ({
  ...profile,
  thresholdPace: type === 'Swim' ? 1 : 4,
  hrZones: [],
  powerZones: [],
  paceZones: []
})

/** What the editor stores for a text. */
function save(type: string, text: string, previous: unknown = null) {
  const sport = sportOf(type)
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(sport)
  return adaptStructuredWorkout(
    normalizeStructuredWorkoutForPersistence(
      { steps: parse(text, type) },
      {
        refs: sport,
        workoutType: type,
        targetPolicy,
        targetFormatPolicy,
        manualEdit: { previous }
      }
    ),
    { source: 'MANUAL_EDIT', zoneProfileSnapshot: createZoneProfileSnapshot(sport) }
  )!
}

const write = (type: string, structure: unknown, exactTargets = true) =>
  serializeCanonicalForIntervals({
    title: 'x',
    description: '',
    type,
    structure,
    workout: { type } as any,
    liveSportSettings: sportOf(type),
    exactTargets
  })

const power = (value: number) => ({ power: { value, units: '%' } })
const range = (start: number, end: number, ramp = false) => ({
  power: { range: { start, end }, ramp, units: '%' }
})
const speed = (value: number) => ({ pace: { value, units: 'm/s' } })
const speeds = (start: number, end: number) => ({ pace: { range: { start, end }, units: 'm/s' } })

/** Sport, text, and the step (the one inside a set) it stands for. */
const LINES: [string, string, Record<string, unknown>][] = [
  ['Ride', '- 10m 65%', { durationSeconds: 600, ...power(0.65) }],
  ['Ride', '- 10m 65 %', { durationSeconds: 600, name: undefined, ...power(0.65) }],
  ['Ride', '- 1,5h 65,5 %', { durationSeconds: 5400, name: undefined, ...power(0.66) }],
  ['Ride', '- 10 m 80,5 – 90 %', { durationSeconds: 600, ...range(0.81, 0.9) }],
  ['Ride', '- 1 h 30 m 65 %', { durationSeconds: 5400, ...power(0.65) }],
  ['Ride', '- 90 s 150 %', { durationSeconds: 90, ...power(1.5) }],
  ['Ride', '- 2,5 m 110 %', { durationSeconds: 150, ...power(1.1) }],
  ['Ride', '- 45 m 65 %', { durationSeconds: 2700, ...power(0.65) }],
  ['Ride', '- 400 m 150%', { distance: 400, ...power(1.5) }],
  ['Ride', '- 10m 200w/90rpm', { cadence: 90, power: { value: 200, units: 'w' } }],
  ['Ride', '- 10m 200 W', { name: undefined, power: { value: 200, units: 'w' } }],
  ['Ride', '- 10m 90% (225 W)', { name: '(225 W)', ...power(0.9) }],
  ['Ride', '- 10m 200 watts', { name: undefined, power: { value: 200, units: 'w' } }],
  ['Ride', '- 10m 200w 90 rpm', { cadence: 90, power: { value: 200, units: 'w' } }],
  ['Ride', '- 10m 145 bpm', { name: undefined, heartRate: { value: 145, units: 'bpm' } }],
  ['Ride', '- 10m ramp 10% – 80%', { ...range(0.1, 0.8, true) }],
  ['Ride', '- 10m ramp 10-80%', { ...range(0.1, 0.8, true) }],
  ['Ride', '- 10m ramp 100 W – 200 W', { power: { range: { start: 100, end: 200 }, ramp: true } }],
  ['Ride', '- Climb 6.5% 10m 90%', { name: 'Climb 6.5%', ...power(0.9) }],
  ['Ride', '- 10m Climb 8 % grade', { name: 'Climb 8 % grade', durationSeconds: 600 }],
  ['Ride', '- Climb 8 % grade 10m 90%', { name: 'Climb 8 % grade', ...power(0.9) }],
  ['Ride', '- 10m 90% Climb 6.5%', { name: 'Climb 6.5%', ...power(0.9) }],
  ['Ride', '- Set 2 10m 90 %', { name: 'Set 2', ...power(0.9) }],
  ['Ride', '- 10m RPE 7', { name: undefined, rpe: 7 }],
  ['Ride', '- 5x 3m 110 % rest 2m', { durationSeconds: 180, ...power(1.1) }],
  ['Run', '- 400 m 4:30/km', { distance: 400, name: undefined, ...speed(3.7037) }],
  ['Run', '- 400m 4:30/km', { distance: 400, ...speed(3.7037) }],
  ['Run', '- 10 m 5:00/km', { durationSeconds: 600, ...speed(3.3333) }],
  ['Run', '- 1,5 km 5:00 min/km', { distance: 1500, ...speed(3.3333) }],
  ['Run', '- 1,5 mi 9:00/mile', { distance: 2414, ...speed(2.9803) }],
  ['Run', '- 10m 8:00/mi - 5:30/km', { durationSeconds: 600, ...speeds(3.0303, 3.3528) }],
  ['Run', '- 10m 5:30/km – 8:00/mi', { durationSeconds: 600, ...speeds(3.0303, 3.3528) }],
  ['Run', '- 1km 145 - 155 bpm', { heartRate: { range: { start: 145, end: 155 }, units: 'bpm' } }],
  ['Run', '- 402.34mtr', { distance: 402.34 }],
  ['Run', '- 440yd 4:30/km', { distance: 402, ...speed(3.7037) }],
  ['Run', '- 8x 400 m 4:30/km rest 90 s', { distance: 400, ...speed(3.7037) }],
  ['Rowing', '- 10m 2:00/500m', { durationSeconds: 600, name: undefined, ...speed(4.1667) }],
  ['Run', '- 10m 5:00/km (12 km/h)', { name: '(12 km/h)', ...speed(3.3333) }],
  ['Ride', '- Warm up / 10m 60%', { name: 'Warm up /', durationSeconds: 600, ...power(0.6) }],
  ['Run', '- Steady / 5 km 4:30/km', { name: 'Steady /', distance: 5000, ...speed(3.7037) }],
  ['Run', '- Build 1/4 mile 10m', { name: 'Build 1/4 mile', durationSeconds: 600 }],
  ['Run', '- 1km / easy', { distance: 1000 }],
  ['Run', '- 400y 4:30/km', { distance: 366, ...speed(3.7037) }],
  ['Rowing', '- 500m 200w', { distance: 500, power: { value: 200, units: 'w' } }],
  ['Rowing', '- 500m 1:50/500m', { distance: 500, ...speed(4.5455) }],
  ['Rowing', '- 2km 1:55-2:00 / 500 m', { distance: 2000, ...speeds(4.1667, 4.3478) }],
  ['Rowing', '- 4x 500mtr 1:50/500m rest 2m', { distance: 500, ...speed(4.5455) }],
  ['Swim', '- 100 yards at 1:40/100 yards', { distance: 91.44, ...speed(0.9144) }],
  ['Swim', '- 100yd 1:40 per 100 yards', { distance: 91.44, ...speed(0.9144) }],
  ['Swim', '- 100m 1:40/100 meters', { distance: 100, ...speed(1) }],
  ['Swim', '- Pull / 200m 1:40 / 100m', { name: 'Pull /', distance: 200, ...speed(1) }],
  ['Swim', '- 12,5 m Sprint', { distance: 12.5, name: 'Sprint' }],
  ['Swim', '- 8x 100 yards 1:40/100 yards on 2:00', { distance: 91.44, sendoffSeconds: 120 }],
  ['Swim', '- 8x 25y on 0:30', { distance: 22.86, sendoffSeconds: 30 }],
  ['Swim', '- 8x 100m Smooth 1:40/100m on 2:00', { distance: 100, sendoffSeconds: 120 }],
  ['Swim', '- 200m 80 % LTHR', { heartRate: { value: 0.8, units: 'LTHR' } }]
]

const leaves = (steps: any[]): any[] =>
  steps.flatMap((step) => (step.steps?.length ? leaves(step.steps) : [step]))

describe('a line of the text editor', () => {
  it.each(LINES)('%s %j is read', (type, text, step) => {
    expect(leaves(parse(text, type))[0]).toMatchObject(step)
    expect(unread(text, type)).toEqual([])
  })

  it.each(LINES)('%s %j comes back as the same steps', (type, text) => {
    const first = save(type, text)
    const written = write(type, first)
    expect(unread(written, type), written).toEqual([])

    const share = (target: any) => {
      const { start, end } = target?.range ?? { start: target?.value, end: target?.value }
      return target && [start, end].map((value) => Number(value.toFixed(2)))
    }
    const shape = (structure: any) =>
      leaves(expandWallRests(structure.steps)).map((step) => ({
        type: step.type,
        name: step.name ?? (step.type === 'Rest' ? 'Rest' : undefined),
        // The time of a distance follows from its pace, which is written in whole seconds.
        seconds: step.prescribedBy === 'distance' ? undefined : step.durationSeconds,
        meters: step.prescribedBy === 'time' ? undefined : step.distance,
        cadence: step.cadence,
        rpe: step.rpe,
        power: share(step.power),
        heartRate: share(step.heartRate)
      }))
    const mps = (structure: any) =>
      leaves(structure.steps).flatMap(({ pace }) =>
        pace ? [pace.rangeMps.min, pace.rangeMps.max] : []
      )
    const second = save(type, written, first)
    expect(shape(second), written).toEqual(shape(first))
    expect(mps(second)).toHaveLength(mps(first).length)
    mps(second).forEach((value, index) =>
      expect(Math.abs(value / mps(first)[index]! - 1), written).toBeLessThan(0.006)
    )
    expect(write(type, second)).toBe(written)
  })

  it.each([
    ['Ride', '- 10m 3,5 W/kg'],
    ['Ride', '- 10m 3.5W/kg'],
    ['Ride', '- 10m 5W/kg'],
    ['Ride', '- 10m 2:00/500m'],
    ['Ride', '- 10m Zone 2'],
    ['Ride', '- 10m RPE 6-7'],
    ['Ride', '- 10m ramp 50% to 75%'],
    ['Run', '- 5:00/km 10m'],
    ['Run', '- Z2 10m'],
    ['Rowing', '- 2:00/500m 10m']
  ])('%s %j is refused: its target is not read', (type, text) => {
    expect(unread(text, type)).toEqual([1])
  })
})

describe('a name with a target in it', () => {
  it.each([
    ['Ride', 'Climb at 6.5% grade'],
    ['Ride', 'Hold 200 W'],
    ['Ride', 'Threshold 90%'],
    ['Ride', 'Over 80-90%'],
    ['Ride', 'Spin at 100rpm'],
    ['Ride', 'Hold 3,5 W/kg'],
    ['Ride', 'Easy (RPE 3-4)'],
    ['Ride', 'RPE 7'],
    ['Run', 'Below 150 bpm'],
    ['Run', 'Slower than 5:00 min/km'],
    ['Run', 'Zone 2'],
    ['Rowing', 'Around 2:00/500m'],
    ['Ride', 'Ramp Zone 2 to Zone 3'],
    ['Ride', 'Keep the HR below 140'],
    ['Run', 'Pace yourself'],
    ['Swim', 'Z2 drill'],
    ['Swim', 'Faster than 1:40/100m']
  ])('%s %j stays a name, with a target or without one', (type, name) => {
    const length = type === 'Swim' ? { distance: 100 } : { durationSeconds: 600 }
    const targets = [
      {},
      { heartRate: { value: 0.8, units: 'LTHR' } },
      ...(type === 'Ride' ? [power(0.8)] : [])
    ]
    for (const target of targets) {
      const written = write(type, { steps: [{ type: 'Active', name, ...length, ...target }] })
      expect(unread(written, type), written).toEqual([])
      const [step] = parse(written, type)
      expect(step, written).toMatchObject({ name, ...length, ...target })
      const read = ['power', 'heartRate', 'pace', 'cadence', 'rpe'].filter((key) => step[key])
      expect(read, written).toEqual(Object.keys(target))
    }
  })
})

describe('a timed swim', () => {
  it.each(['RPE 7 effort', 'At 1:40/100m'])('keeps the name %j', (name) => {
    const steps = [{ type: 'Active', name, durationSeconds: 600, pace: { value: 1, units: 'm/s' } }]
    const [step] = parse(write('Swim', { steps }), 'Swim')
    expect(step).toMatchObject({ name, durationSeconds: 600, ...speed(1) })
    expect(step.rpe).toBeUndefined()
  })
})

describe('an odd distance', () => {
  it('stays a quarter mile', () => {
    const steps = [{ type: 'Active', distance: 402.336 }]
    expect(write('Run', { steps })).toBe('- 402.34mtr')
    // As it was written before, in a text that is still open.
    expect(parse('- 402.336mtr', 'Run')[0].distance).toBe(402.34)
    expect(parse('- 100.000m', 'Run')[0].distance).toBe(100000)
  })

  it('goes to Intervals.icu in yards from a yard pool', () => {
    const structure = save('Swim', '- 20x 25yd')
    expect(write('Swim', structure, false)).toBe('20x\n  - 25y')
    expect(parse('- 25y', 'Swim')[0].distance).toBe(22.86)
    expect(write('Swim', { steps: [{ type: 'Active', distance: 12.5 }] }, false)).toBe('- 13mtr')
  })
})

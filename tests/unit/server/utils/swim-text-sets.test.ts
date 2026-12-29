import { describe, expect, it } from 'vitest'

import {
  serializeCanonicalForGarmin,
  serializeCanonicalForIntervals,
  serializeCanonicalDownload
} from '../../../../server/utils/canonical-workout-serializer'
import {
  computeStructuredWorkoutMetrics,
  normalizeStructuredWorkoutForPersistence
} from '../../../../server/utils/structured-workout-persistence'
import { extractSwimDistanceFromText } from '../../../../server/utils/swim-structure'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'
import { resolveWorkoutTargeting } from '../../../../trigger/utils/workout-targeting'

const parse = (text: string, workoutType = 'Swim'): any[] =>
  WorkoutParser.parseIntervalsICU(text, { workoutType })
const unread = (text: string, workoutType = 'Swim') =>
  WorkoutParser.findUnreadIntervalLines(text, { workoutType })

function save(type: string, text: string, sport: any = {}, previous: unknown = null) {
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(sport)
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0, ...sport }
  const structure = adaptStructuredWorkout(
    normalizeStructuredWorkoutForPersistence(
      { steps: parse(text, type) },
      {
        refs,
        workoutType: type,
        targetPolicy,
        targetFormatPolicy,
        manualEdit: { previous }
      }
    ),
    { source: 'MANUAL_EDIT', zoneProfileSnapshot: createZoneProfileSnapshot(sport) }
  )!
  const metrics = computeStructuredWorkoutMetrics(structure, {
    refs,
    workoutType: type,
    fallbackOrder: targetPolicy.fallbackOrder as any
  })
  return { structure, metrics }
}

const editorText = (type: string, structure: unknown, exactTargets = true) =>
  serializeCanonicalForIntervals({
    title: 'x',
    description: '',
    type,
    structure,
    workout: { type } as any,
    exactTargets
  })

describe('a set written on one line', () => {
  it('has its repeats, its pace and its send-off', () => {
    const text = '- 8x 100yd at 1:30/100yd on 2:00'
    expect(parse(text)).toEqual([
      {
        type: 'Active',
        reps: 8,
        steps: [
          expect.objectContaining({
            distance: 91.44,
            sendoffSeconds: 120,
            pace: { value: 1.016, units: 'm/s' },
            name: undefined
          })
        ]
      }
    ])
    expect(unread(text)).toEqual([])

    const first = save('Swim', text)
    expect(first.metrics).toMatchObject({ durationSec: 960, distanceMeters: 732 })
    const written = editorText('Swim', first.structure)
    expect(written).toBe('8x\n  - 100yd 1:38/100m Pace\n  - Rest 30s')
    const second = save('Swim', written, {}, first.structure)
    expect(second.metrics).toEqual(first.metrics)
    expect(editorText('Swim', second.structure)).toBe(written)
  })

  it.each([
    ['- 8x100m on 2:00', { distance: 100, sendoffSeconds: 120 }],
    ['- 8 × 100m 1:40/100m, leaving 2:00', { distance: 100, sendoffSeconds: 120 }],
    ['- 8x 100m send-off 2:00', { distance: 100, sendoffSeconds: 120 }],
    ['- 8x 100m Fast 2:00 send-off', { distance: 100, sendoffSeconds: 120, name: 'Fast' }],
    ['- 8x Fast 100m every 90s RPE 7', { distance: 100, sendoffSeconds: 90, rpe: 7 }]
  ])('reads %j', (text, step) => {
    const [group] = parse(text)
    expect(group.reps).toBe(8)
    expect(group.steps).toEqual([expect.objectContaining(step)])
    expect(unread(text)).toEqual([])
  })

  it.each([
    ['Swim', '- 8x 100m 1:40/100m rest 20s', 20],
    ['Swim', '- 8x 100m (20s rest)', 20],
    ['Run', '- 8x 400m 4:00/km, rest 90s', 90],
    ['Ride', '- 8x 3m 110% with 2m recovery', 120],
    // The length right before the word is not the rest
    ['Swim', '- 8x 50m rest 15s', 15],
    ['Run', '- 8x 400m rest 1:30', 90],
    ['Ride', '- 8x 20m recovery 5m 90%', 300]
  ])('puts a rest into the set, %s %j', (type, text, seconds) => {
    const [group] = parse(text, type)
    expect(group.reps).toBe(8)
    expect(group.steps).toHaveLength(2)
    const length = text.match(/8x (\d+)m/)![1]
    expect(group.steps[0]).toMatchObject(
      type === 'Ride' ? { durationSeconds: Number(length) * 60 } : { distance: Number(length) }
    )
    expect(group.steps[1]).toEqual({ type: 'Rest', name: 'Rest', durationSeconds: seconds })
    expect(unread(text, type)).toEqual([])
  })

  it('takes in the lines that are indented under it', () => {
    const steps = parse('- 8x 100m\n  - Rest 20s\n- 200m Easy')
    expect(steps).toHaveLength(2)
    expect(steps[0].steps).toHaveLength(2)
  })

  it.each([
    ['Swim', '- 8x 100 on 2:00'],
    ['Swim', '- 8x 100m @ 2:00'],
    ['Swim', '- 3x 4x 100m on 2:00'],
    ['Swim', '- 4x 100m 1:40/100m 200m'],
    ['Ride', '- 5x 3m 110% 2m 50%'],
    ['Run', '- 4x 400m 90s jog'],
    ['Ride', '- 20x 30s/30s 120%']
  ])('is refused when it says more than can be kept, %s %j', (type, text) => {
    expect(unread(text, type)).toEqual([1])
  })

  it('has metres on a run when so many minutes are too long for the whole set', () => {
    expect(parse('- 4x 100m strides', 'Run')[0].steps[0]).toMatchObject({ distance: 100 })
    expect(parse('- 2x 50m Z2', 'Run')[0].steps[0]).toMatchObject({ durationSeconds: 3000 })
  })

  it('does not double a rest that the name repeats', () => {
    const rest = { type: 'Rest', name: 'Rest', durationSeconds: 20 }
    const steps = [{ type: 'Active', name: 'Free rest 0:20', distance: 100 }, rest]
    expect(parse(editorText('Swim', { steps }))).toEqual([
      expect.objectContaining({ distance: 100 }),
      rest
    ])
    expect(parse('- 100m rest 20s\n- Rest 30s')).toHaveLength(3)
  })

  it('reads a send-off or a rest on a line inside a repeat', () => {
    expect(parse('8x\n  - 100yd on 2:00')[0].steps).toEqual([
      expect.objectContaining({ distance: 91.44, sendoffSeconds: 120 })
    ])
    expect(parse('- 100m Easy 20s rest')).toEqual([
      expect.objectContaining({ distance: 100, name: 'Easy' }),
      { type: 'Rest', name: 'Rest', durationSeconds: 20 }
    ])
    expect(parse('- Rest 20s')).toEqual([{ type: 'Rest', name: 'Rest', durationSeconds: 20 }])
  })
})

describe('a step whose name looks like a set', () => {
  it.each([
    ['Swim', '8x100m', { distance: 100 }],
    ['Swim', '8x 100m Main', { distance: 100 }],
    ['Swim', '4x Drill', { distance: 50 }],
    ['Run', '8x400m', { distance: 400 }],
    ['Run', '8x 400m fast', { distance: 400 }],
    ['Run', '4x Strides', { durationSeconds: 600 }],
    ['Ride', '5x3m', { durationSeconds: 180 }],
    ['Ride', '5x 1m30s', { durationSeconds: 90 }]
  ])('%s %j is not multiplied by the editor', (type, name, length) => {
    const steps = [{ reps: 8, steps: [{ type: 'Active', name, ...length }] }]
    const written = editorText(type, { steps })
    const [group] = parse(written, type)
    expect(group.reps, written).toBe(8)
    expect(group.steps, written).toEqual([expect.objectContaining(length)])
    expect(unread(written, type)).toEqual([])
    const again = editorText(type, { steps: [group] })
    expect(again).toBe(written)
  })
})

describe('decimal signs', () => {
  it.each([
    ['Run', '- 1,5mi at 9:00/mi', { distance: 2414 }],
    ['Run', '- 1,5 km', { distance: 1500 }],
    ['Run', '- 1,500m 5:00/km', { distance: 1500 }],
    ['Run', '- 1.500m 5:00/km', { distance: 1500 }],
    ['Run', '- 2km 3,5-3,8 m/s', { pace: { range: { start: 3.5, end: 3.8 }, units: 'm/s' } }],
    ['Run', '- 21,0975km 5:00/km', { distance: 21098 }],
    ['Swim', '- 1,5km', { distance: 1500 }],
    ['Swim', '- 1,500m', { distance: 1500 }],
    ['Swim', '- 12,5m Sprint', { distance: 12.5 }],
    ['Swim', '- 100m RPE 6,5', { rpe: 6.5 }],
    ['Ride', '- 1,5h Z2', { durationSeconds: 5400 }],
    ['Ride', '- 2.5m 110%', { durationSeconds: 150 }],
    ['Ride', '- 10m 82,5%', { power: { value: 0.83, units: '%' } }],
    [
      'Ride',
      '- 10m 82.5-87,5%',
      { power: { range: { start: 0.83, end: 0.88 }, ramp: false, units: '%' } }
    ]
  ])('%s %j', (type, text, step) => {
    expect(parse(text, type)).toEqual([expect.objectContaining(step)])
    expect(unread(text, type)).toEqual([])
    const { structure, metrics } = save(type, text, { thresholdPace: 3 })
    const second = save(type, editorText(type, structure), { thresholdPace: 3 }, structure)
    expect(second.metrics.distanceMeters).toBe(metrics.distanceMeters)
    // A pace is written in whole seconds.
    expect(Math.abs(second.metrics.durationSec - metrics.durationSec)).toBeLessThanOrEqual(1)
  })

  it('leaves a list of numbers in a name alone', () => {
    expect(extractSwimDistanceFromText('Ladder 50,100m')?.distance).toBe(100)
    expect(extractSwimDistanceFromText('Swim 1,5km')).toEqual({
      distance: 1500,
      strippedText: 'Swim'
    })
  })

  it.each([
    ['- 10m 90% Climb 6.5%', { name: 'Climb 6.5%', power: { value: 0.9, units: '%' } }],
    ['- 10m 3,5 W/kg', { name: '3,5 W/kg' }]
  ])('leaves a decimal in a name alone, %s', (text, step) => {
    expect(parse(text, 'Ride')).toEqual([expect.objectContaining(step)])
  })

  it('keeps the target next to a percentage or a thousand in the name', () => {
    const power = { value: 0.9, units: '%' }
    const steps = [{ type: 'Active', name: 'Climb at 6.5% grade', durationSeconds: 600, power }]
    expect(parse(editorText('Ride', { steps }), 'Ride')[0]).toMatchObject({ power })
    const race = [{ type: 'Active', name: '1,500m race', distance: 1500 }]
    expect(editorText('Run', { steps: race })).toBe('- 1500mtr race')
  })

  it('does not read a decimal comma in a name as the length', () => {
    const steps = [{ type: 'Active', name: '1,5km loop', distance: 5000 }]
    const [step] = parse(editorText('Run', { steps }), 'Run')
    expect(step.distance).toBe(5000)
  })
})

describe('a yard pool', () => {
  const { structure, metrics } = save('Swim', '20x\n  - 100yd at 1:30/100yd\n  - Rest 20s')

  it('keeps its length over every repeat', () => {
    expect(metrics.distanceMeters).toBe(1829)
    expect(extractSwimDistanceFromText('1650 yards')?.distance).toBe(1508.76)
  })

  it('comes back from the editor as it was', () => {
    const written = editorText('Swim', structure)
    expect(written).toContain('- 100yd ')
    expect(save('Swim', written, {}, structure).metrics).toEqual(metrics)
    expect(editorText('Swim', structure, false)).toContain('- 100y ')
  })
})

describe('stroke and equipment', () => {
  const step = { type: 'Active', name: 'Drill', distance: 100, stroke: 'Kick' }
  const steps = [
    { ...step, equipment: ['Fins', 'Pull buoy'], pace: { value: 1, units: 'm/s' } },
    {
      reps: 4,
      steps: [
        { ...step, stroke: 'IM' },
        { type: 'Rest', durationSeconds: 20 }
      ]
    }
  ]

  it('survive an edit of the text', () => {
    const written = editorText('Swim', { steps })
    expect(written).toContain(
      '- 100mtr Drill 1:40/100m Pace [stroke: Kick] [equipment: Fins, Pull buoy]'
    )
    const { structure } = save('Swim', `${written}\n- 200m Easy`, {}, { steps })
    expect(structure.steps[0]).toMatchObject({
      name: 'Drill',
      stroke: 'Kick',
      equipment: ['Fins', 'Pull buoy']
    })
    expect(structure.steps[1].steps[0]).toMatchObject({ name: 'Drill', stroke: 'IM' })
    expect(structure.steps[2]).not.toHaveProperty('stroke')
    expect(editorText('Swim', { steps: structure.steps.slice(0, 2) })).toBe(written)
  })

  it('stay words of the name for Intervals.icu', () => {
    expect(editorText('Swim', { steps }, false)).toContain('Drill, Kick, Fins, Pull buoy')
  })
})

describe('the load of a swim without a threshold', () => {
  it.each(['1:20/100m', '1:20-1:25/100m', '1:10/100yd'])('is not its speed, %s', (pace) => {
    expect(save('Swim', `- 1800s ${pace}`).metrics.tss).toBe(28)
  })

  it('still follows the pace with one', () => {
    expect(save('Swim', '- 1800s 1:20/100m', { thresholdPace: 1.25 }).metrics.tss).toBe(50)
  })
})

it('sends no power of cycling to a watch for a run', () => {
  const steps = [{ type: 'Active', durationSeconds: 600, power: { value: 0.8, units: '%' } }]
  const targetOf = (type: string, liveSportSettings: any) =>
    (
      serializeCanonicalForGarmin({
        title: 'x',
        description: '',
        type,
        structure: { steps },
        workout: { type, user: { ftp: 250 } },
        liveSportSettings,
        liveUserFtp: 250
      }) as any
    ).segments[0].steps[0]
  const general = { isDefault: true, ftp: 250 }
  expect(targetOf('Run', general).targetType).not.toBe('POWER')
  expect(targetOf('Run', { types: ['Run'], ftp: 300 }).targetValueLow).toBe(230)
  expect(targetOf('Ride', general).targetValueLow).toBe(190)
  expect(() =>
    serializeCanonicalDownload({
      title: 'x',
      description: '',
      format: 'fit',
      structure: { steps },
      workout: { type: 'Run', user: { ftp: 250 } }
    })
  ).not.toThrow()
})

it('keeps the pace and time of repeated pool lengths through a text edit', () => {
  const first = save('Swim', '- 40x 25yd 1:30/100yd')
  const written = editorText('Swim', first.structure)
  const second = save('Swim', written, {}, first.structure)
  expect(second.metrics).toEqual(first.metrics)
  expect(written).toContain('25yd 1:30/100yd Pace')
})

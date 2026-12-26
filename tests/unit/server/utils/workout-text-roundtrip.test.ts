import { describe, expect, it } from 'vitest'

import { serializeCanonicalForIntervals } from '../../../../server/utils/canonical-workout-serializer'
import {
  computeStructuredWorkoutMetrics,
  normalizeStructuredWorkoutForPersistence
} from '../../../../server/utils/structured-workout-persistence'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'
import { resolveWorkoutTargeting } from '../../../../trigger/utils/workout-targeting'

const settings = {
  ftp: 250,
  lthr: 170,
  maxHr: 190,
  thresholdPace: 4,
  hrZones: [
    { min: 100, max: 130 },
    { min: 131, max: 150 },
    { min: 151, max: 160 },
    { min: 161, max: 175 }
  ],
  powerZones: [
    { min: 0, max: 137 },
    { min: 138, max: 187 },
    { min: 188, max: 225 },
    { min: 226, max: 262 }
  ],
  paceZones: [
    { min: 2, max: 2.99 },
    { min: 3, max: 3.6 },
    { min: 3.61, max: 4.19 },
    { min: 4.2, max: 5.5 }
  ]
}
const swimSettings = {
  ...settings,
  thresholdPace: 1,
  paceZones: [
    { min: 0.5, max: 0.8 },
    { min: 0.81, max: 0.95 },
    { min: 0.96, max: 1.1 }
  ]
}

/** What the structure route does with the text of the editor. */
function save(type: string, text: string, sport: any, previous: unknown = null) {
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(sport)
  const context = { refs: sport, workoutType: type }
  const normalized = normalizeStructuredWorkoutForPersistence(
    { steps: WorkoutParser.parseIntervalsICU(text, { workoutType: type }) },
    { ...context, targetPolicy, targetFormatPolicy, manualEdit: { previous } }
  )
  const structure = adaptStructuredWorkout(normalized, {
    source: 'MANUAL_EDIT',
    forceReadapt: true,
    zoneProfileSnapshot: createZoneProfileSnapshot(sport)
  })!
  const metrics = computeStructuredWorkoutMetrics(structure, {
    ...context,
    fallbackOrder: targetPolicy.fallbackOrder as any
  })
  return { structure, metrics }
}

const editorText = (type: string, structure: unknown, sport: any) =>
  serializeCanonicalForIntervals({
    title: 'Edited',
    description: '',
    type,
    structure,
    workout: { type } as any,
    liveSportSettings: sport
  })

const leaves = (steps: any[]): any[] =>
  steps.flatMap((step) => (step.steps?.length ? leaves(step.steps) : [step]))

const RUN = [
  '- Fast 10m 5:00/km',
  '- Strides 100m 5:00/km',
  '- 400m 4:10/km Pace',
  '- 400mtr 90% Pace',
  '- 1km 4:45-5:00/km Pace',
  '- 1mi 8:00/mi Pace',
  '- 200m Z2',
  '- 90m Z2 HR',
  '- 120m Z2',
  '- Long 2h 70-75% LTHR',
  '- 1h15m Z2 Pace',
  '- 20m Z2-3 Pace',
  '- 10m 80% Pace',
  '- 10m 75-80% HR',
  '- 20m 150bpm',
  '- 20m 140-150bpm',
  '- 5m 200w',
  '- Hills 45s 110%',
  '- Easy 10m',
  '- 5km',
  '- 1609m 5:00/km',
  '- 400yd Z2',
  'Warmup\n- 10m 60-70% LTHR\n\nMain Set\n4x\n  - 800m 4:00/km\n  - Jog 2m 60% LTHR\n\nCooldown\n- 10m 60% LTHR',
  'Warmup\n- 10m 6:00/km\n- Rest 2m\n\nMain Set\n- 20m 4:30/km'
]
const RIDE = [
  '- 10m 60%',
  '- Endurance 1h30m 65-75%',
  '- 120m Z2',
  '- 200m 60%',
  '- 20m 200w',
  '- 20m 200-220w 90rpm',
  '- 10m ramp 50-70%',
  '- 10m ramp 150-250w',
  '- 30s 150%',
  '- 5m Z4',
  '- 10m Z2 HR',
  '- 10m 80% LTHR',
  '- 10m 140bpm',
  '- 10km 65%',
  '- Rest 5m 50%',
  '- 10m',
  '- Rest 5m',
  '- Easy 10m',
  '- Climb 8m30s 95-100%',
  'Warmup\n- 10m 50-70%\n\nMain Set\n5x\n  - 3m 110%\n  - 3m 50%\n\nCooldown\n- 10m 60-40%',
  '- 20m 90% 85rpm',
  '- 2h Z2-3'
]
const SWIM = [
  '- 400m Easy',
  '- 200m at 1:40/100m',
  '- 100m 1:35-1:40/100m',
  '- 50m Drill',
  '- 1km 90% Pace',
  '- 400mtr Z2 Pace',
  '- 200m Pull 80% LTHR',
  '- 25m Sprint',
  '- 100yd 1:30/100yd',
  '- Rest 30s',
  '- 100m 3:00/100m',
  '- 1500m Z2 HR',
  '- 200m Kick',
  '- 10m Easy 70% LTHR',
  '- 200m 85-90% Pace',
  '- 300m Z1-2 Pace',
  '- 100m 140bpm',
  '4x\n  - 100m 1:40/100m\n  - Rest 20s',
  'Warmup\n- 200m Easy\n\nMain Set\n8x\n  - 50m Fast 1:20/100m\n  - Rest 15s\n\nCooldown\n- 200m Easy',
  '- 2km'
]

const FORMATS = {
  default: {},
  zones: { heartRate: { mode: 'zone' }, pace: { mode: 'zone' }, power: { mode: 'zone' } },
  absolute: { heartRate: { mode: 'bpm' }, pace: { mode: 'absolutePace' }, power: { mode: 'watts' } }
}

describe.each(Object.entries(FORMATS))('text of a saved workout, %s format', (_name, format) => {
  it.each([
    ...RUN.map((text) => ['Run', text] as const),
    ...RIDE.map((text) => ['Ride', text] as const),
    ...SWIM.map((text) => ['Swim', text] as const)
  ])('%s %j is the same workout after it is opened and saved', (type, text) => {
    const sport = { ...(type === 'Swim' ? swimSettings : settings), targetFormatPolicy: format }
    const first = save(type, text, sport)
    const written = editorText(type, first.structure, sport)
    const second = save(type, written, sport, first.structure)

    const shape = ({ structure }: typeof first) =>
      leaves(structure.steps).map((step) => ({
        type: step.type,
        name: step.name,
        seconds: step.durationSeconds,
        meters: step.distance,
        targets: ['power', 'heartRate', 'pace', 'cadence', 'rpe'].filter((key) => step[key])
      }))
    expect(shape(second), written).toEqual(shape(first))
    expect(second.metrics.distanceMeters / (first.metrics.distanceMeters || 1)).toBeCloseTo(
      first.metrics.distanceMeters ? 1 : 0,
      1.5
    )
    expect(Math.abs(second.metrics.durationSec - first.metrics.durationSec), written).toBeLessThan(
      Math.max(2, first.metrics.durationSec * 0.01)
    )
    expect(Math.abs(second.metrics.tss - first.metrics.tss), written).toBeLessThanOrEqual(
      Math.max(1, first.metrics.tss * 0.02)
    )
    expect(editorText(type, second.structure, sport)).toBe(written)
  })
})

describe('a run at a typed pace', () => {
  it('keeps the pace and its totals, also inside a zone', () => {
    const { structure, metrics } = save('Run', '- Fast 10m 5:00/km', settings)
    expect(structure.steps[0].pace).toMatchObject({ kind: 'absolute', rangeMps: { min: 3.3333 } })
    expect(metrics).toMatchObject({ durationSec: 600, distanceMeters: 2000 })
    expect(editorText('Run', structure, settings)).toBe('- Fast 10m 5:00/km Pace')
  })
})

describe('a step planned by distance', () => {
  const context = { refs: settings as any, fallbackOrder: ['pace'] as any, workoutType: 'Run' }
  const step = {
    type: 'Active',
    distance: 400,
    durationSeconds: 120,
    pace: { value: 4, units: 'm/s' }
  }
  const saved = (steps: any[]) => {
    const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(settings)
    return normalizeStructuredWorkoutForPersistence(
      { steps },
      {
        ...context,
        targetPolicy,
        targetFormatPolicy,
        manualEdit: { previous: null }
      }
    ).steps
  }

  it('takes its time from the current pace', () => {
    expect(computeStructuredWorkoutMetrics({ steps: [step] }, context).durationSec).toBe(100)
    expect(saved([step])[0]).toMatchObject({ durationSeconds: 100, prescribedBy: 'distance' })
  })

  it('keeps the stored time when no target says how fast it goes', () => {
    const { pace: _pace, ...open } = step
    expect(computeStructuredWorkoutMetrics({ steps: [open] }, context).durationSec).toBe(120)
  })

  it('writes only its distance', () => {
    expect(editorText('Run', { steps: [step] }, settings)).toBe('- 400mtr 4:10/km Pace')
  })

  it('stays by distance when its time becomes a round one', () => {
    const [first] = saved([{ ...step, distance: 2000, durationSeconds: 500 }])
    const [second] = saved([{ ...first, pace: { value: 3.3333, units: 'm/s' } }])
    expect(second).toMatchObject({ distance: 2000, durationSeconds: 600, prescribedBy: 'distance' })
  })
})

it('gives a rest without a target none', () => {
  const steps = [{ type: 'Rest', durationSeconds: 30 }]
  expect(editorText('Swim', { steps }, swimSettings)).toBe('- Rest 30s')
  expect(editorText('Ride', { steps }, settings)).toBe('- Rest 30s')
})

it('adds no target to a typed step, also when the athlete trains by one metric only', () => {
  const sport = {
    ...settings,
    targetPolicy: {
      primaryMetric: 'power',
      fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
      strictPrimary: true,
      allowMixedTargetsPerStep: false
    }
  }
  for (const text of ['- Rest 5m', '- Steady 20m']) {
    expect(editorText('Ride', save('Ride', text, sport).structure, sport)).toBe(text)
  }
})

it('reads uneven metres and yards on a run', () => {
  const step = (text: string) =>
    WorkoutParser.parseIntervalsICU(text, { workoutType: 'Run' })[0] as any
  expect(step('- 1609m 5:00/km')).toMatchObject({ distance: 1609 })
  expect(step('- 400yd Z2')).toMatchObject({ distance: 366 })
  expect(step('- 210m Z2 HR')).toMatchObject({ durationSeconds: 12600 })
})

it.each([
  ['2 mile loop', { durationSeconds: 90 }, '- 2-mile loop 90s 60%'],
  ['1 mile rep', { distance: 1609 }, '- 1-mile rep 1609mtr 60%'],
  ['50 yd strides', { durationSeconds: 600 }, '- 50-yd strides 10m 60%']
])('reads no length from the name %s', (name, length, text) => {
  const power = { value: 0.6, units: '%' }
  const written = editorText(
    'Ride',
    { steps: [{ type: 'Active', name, ...length, power }] },
    settings
  )
  expect(written).toBe(text)
  const [step] = WorkoutParser.parseIntervalsICU(written, { workoutType: 'Ride' })
  expect(step).toMatchObject(length)
  expect('distance' in step! && 'durationSeconds' in step!).toBe(false)
})

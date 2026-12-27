import { describe, expect, it, vi } from 'vitest'

import {
  serializeCanonicalDownload,
  serializeCanonicalForGarmin,
  serializeCanonicalForIntervals
} from '../../../../server/utils/canonical-workout-serializer'
import { compileWorkoutPlanDraftToStructure } from '../../../../server/utils/structured-workout-draft'
import { normalizeIntervalsPlannedWorkout } from '../../../../server/utils/intervals'
import {
  computeStructuredWorkoutMetrics,
  normalizeStructuredWorkoutForPersistence
} from '../../../../server/utils/structured-workout-persistence'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'
import { isIntervalsImport, splitPaceTarget } from '../../../../shared/planned-step-distance'
import { resolveWorkoutTargeting } from '../../../../trigger/utils/workout-targeting'

const { fitMessages } = vi.hoisted(() => ({
  fitMessages: [] as Array<{ name: string; data: any }>
}))
vi.mock('@markw65/fit-file-writer', () => ({
  FitWriter: class {
    writeMessage(name: string, data: any) {
      fitMessages.push({ name, data })
    }
    finish() {
      return new DataView(new ArrayBuffer(0))
    }
  }
}))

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

const editorText = (type: string, structure: unknown, sport: any, exactTargets = false) =>
  serializeCanonicalForIntervals({
    title: 'Edited',
    description: '',
    type,
    structure,
    workout: { type } as any,
    liveSportSettings: sport,
    exactTargets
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
    const exact = text.includes('yd') && type === 'Swim'
    const written = editorText(type, first.structure, sport, exact)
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
    expect(editorText(type, second.structure, sport, exact)).toBe(written)
  })
})

describe('a typed single value', () => {
  // A threshold of 0.9 m/s, where 90% is 0.81 m/s and 0.9 itself is a speed in the zones.
  const swim = {
    ...swimSettings,
    thresholdPace: 0.9,
    paceZones: [
      { min: 0.66, max: 0.8 },
      { min: 0.81, max: 1.26 }
    ]
  }
  it.each([
    ['Swim', '- 1000mtr 90% Pace', swim],
    ['Swim', '- 100mtr 110% Pace', swim],
    ['Swim', '- 200mtr 85-90% Pace', swim],
    ['Swim', '- 200mtr 80% LTHR', swim],
    ['Run', '- 10m 90% Pace', settings],
    ['Run', '- 1km 105% Pace', { ...settings, thresholdPace: 2.1 }],
    ['Run', '- Easy 40m 75% LTHR', settings],
    ['Ride', '- 20m 100%', settings],
    ['Ride', 'Warmup\n- 10m 60%', settings]
  ])('%s %j stays as it is over several saves', (type, text, sport) => {
    let saved = save(type, text, sport)
    const { metrics } = saved
    const written = editorText(type, saved.structure, sport)
    expect(written.replace('1km', '1000mtr')).toContain(
      text.split('\n').at(-1)!.replace('1km', '1000mtr')
    )
    for (let round = 0; round < 3; round++) {
      saved = save(type, editorText(type, saved.structure, sport), sport, saved.structure)
      expect(editorText(type, saved.structure, sport)).toBe(written)
      expect(saved.metrics).toEqual(metrics)
    }
  })

  it('takes a stored or generated speed labelled as a pace for a speed', () => {
    const steps = [{ type: 'Active', durationSeconds: 600, pace: { value: 3.6, units: 'Pace' } }]
    const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(settings)
    const normalized = normalizeStructuredWorkoutForPersistence(
      { steps },
      {
        refs: settings,
        workoutType: 'Run',
        targetPolicy,
        targetFormatPolicy,
        manualEdit: { previous: null }
      }
    )
    expect(normalized.steps[0].pace.value).toBeCloseTo(0.9)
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

/** What generation saves for the draft of the model. */
function generate(type: string, steps: any[], sport: any) {
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(sport, null, type)
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0, ...sport }
  const structure = adaptStructuredWorkout(
    normalizeStructuredWorkoutForPersistence(
      compileWorkoutPlanDraftToStructure({ coachInstructions: '', steps }),
      { refs, workoutType: type, targetPolicy, targetFormatPolicy }
    ),
    { source: 'AI_GENERATION', zoneProfileSnapshot: createZoneProfileSnapshot(sport) }
  )!
  return { structure, metrics: metricsOf(type, structure, sport) }
}

const metricsOf = (type: string, structure: unknown, sport: any) =>
  computeStructuredWorkoutMetrics(structure, {
    refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0, ...sport },
    workoutType: type,
    fallbackOrder: resolveWorkoutTargeting(sport, null, type).targetPolicy.fallbackOrder as any
  })

function importWorkout(type: string, steps: any[]) {
  const event = { id: 1, start_date_local: '2026-12-26T00:00:00', name: 'x', type }
  return normalizeIntervalsPlannedWorkout({ ...event, workout_doc: { steps } } as any, 'user')
    .structuredWorkout!
}

function garminSteps(type: string, structure: unknown, sport: any): any[] {
  const payload: any = serializeCanonicalForGarmin({
    title: 'x',
    description: '',
    type,
    structure,
    workout: { type } as any,
    liveSportSettings: sport
  })
  const flatten = (steps: any[]): any[] =>
    steps.flatMap((step) => (step.steps ? flatten(step.steps) : [step]))
  return flatten(payload.segments[0].steps)
}

function fitSteps(type: string, structure: unknown, sport: any): any[] {
  fitMessages.length = 0
  serializeCanonicalDownload({
    title: 'x',
    description: '',
    format: 'fit',
    structure,
    workout: { type } as any,
    liveSportSettings: sport
  })
  return fitMessages.filter(({ name }) => name === 'workout_step').map(({ data }) => data)
}

const noThresholds = { hrZones: settings.hrZones }
const swimSet = { type: 'Active', name: 'Set', distanceMeters: 100, reps: 10 }
const target = (metric: string, value: number, units?: string) => ({ metric, value, units })
const GENERATED: Array<[string, string, any[], any?]> = [
  ['Swim', 'split and rest', [{ ...swimSet, targetSplit: '1:40/100m', restSeconds: 20 }]],
  ['Swim', 'split and send-off', [{ ...swimSet, targetSplit: '1:40/100m', sendoffSeconds: 120 }]],
  ['Swim', 'send-off alone', [{ ...swimSet, sendoffSeconds: 120 }]],
  ['Swim', 'send-off, no thresholds', [{ ...swimSet, sendoffSeconds: 120 }], noThresholds],
  ['Swim', 'split range', [{ ...swimSet, targetSplit: '1:35-1:40/100m', restSeconds: 15 }]],
  ['Swim', 'split, no thresholds', [{ ...swimSet, targetSplit: '1:40/100m' }], noThresholds],
  [
    'Swim',
    'split and heart rate',
    [{ ...swimSet, targetSplit: '1:30/100yd', target: target('heartRate', 0.8, 'LTHR') }]
  ],
  [
    'Swim',
    'split and effort',
    [{ ...swimSet, targetSplit: '1:40/100m', target: target('rpe', 6) }]
  ],
  [
    'Swim',
    'long timed swim',
    [{ type: 'Active', name: 'Steady', durationSeconds: 1800, targetSplit: '1:40/100m' }]
  ],
  [
    'Walk',
    'distance',
    [{ type: 'Active', distanceMeters: 3000, target: target('pace', 10, '/km') }]
  ],
  ['Walk', 'time', [{ type: 'Active', durationSeconds: 1800, target: target('pace', 10, '/km') }]],
  ['Hike', 'time', [{ type: 'Active', durationSeconds: 7200, target: target('pace', 15, '/km') }]],
  [
    'Ride',
    'bpm',
    [{ type: 'Active', durationSeconds: 1200, target: target('heartRate', 145, 'bpm') }]
  ],
  [
    'Ride',
    'bpm, no thresholds',
    [{ type: 'Active', durationSeconds: 1200, target: target('heartRate', 145, 'bpm') }],
    noThresholds
  ],
  ['Ride', 'watts', [{ type: 'Active', durationSeconds: 1200, target: target('power', 155, 'w') }]]
]

describe.each(Object.entries(FORMATS))('text of a generated workout, %s format', (name, format) => {
  it.each(GENERATED)('%s: %s', (type, _title, draft, profile) => {
    const sport = {
      ...(profile || (type === 'Swim' ? swimSettings : settings)),
      targetFormatPolicy: format
    }
    const first = generate(type, draft, sport)
    const written = editorText(type, first.structure, sport, true)
    const second = save(type, written, sport, first.structure)

    expect(editorText(type, second.structure, sport, true)).toBe(written)
    const { metrics } = second
    // A percentage is written without decimals, which moves a slow pace by up to one percent.
    const close = (key: 'durationSec' | 'distanceMeters' | 'tss') =>
      expect(Math.abs(metrics[key] - first.metrics[key]), `${key}: ${written}`).toBeLessThanOrEqual(
        Math.max(1, first.metrics[key] * 0.015)
      )
    close('durationSec')
    close('distanceMeters')
    // Without a threshold the load is a guess, and another one for a zone than for a heart rate.
    if (!(profile && name === 'zones')) close('tss')

    const garmin = [first, second].map(({ structure }) => garminSteps(type, structure, sport))
    const fit = [first, second].map(({ structure }) => fitSteps(type, structure, sport))
    expect(garmin[1]!.map((step) => [step.durationType, step.durationValue])).toEqual(
      garmin[0]!.map((step) => [step.durationType, step.durationValue])
    )
    expect(garmin[1]!.map((step) => step.targetType)).toEqual(
      garmin[0]!.map((step) => step.targetType)
    )
    expect(fit[1]!.map((step) => [step.duration_type, step.duration_value])).toEqual(
      fit[0]!.map((step) => [step.duration_type, step.duration_value])
    )
    expect(fit[1]!.map((step) => step.target_type)).toEqual(fit[0]!.map((step) => step.target_type))
    if (name === 'absolute') expect(garmin[1]![0].description).toBe(garmin[0]![0].description)
  })
})

describe('a generated swim', () => {
  it('has its split as pace in the text, on Garmin and in FIT', () => {
    const steps = [{ ...swimSet, targetSplit: '1:40/100m', sendoffSeconds: 120 }]
    // Also as it was saved before the split became a pace.
    const old = compileWorkoutPlanDraftToStructure({ coachInstructions: '', steps } as any)
    for (const structure of [generate('Swim', steps, noThresholds).structure, old]) {
      expect(editorText('Swim', structure, noThresholds)).toBe(
        '10x\n  - 100mtr Set 1:40/100m Pace\n  - Rest 20s'
      )
      expect(garminSteps('Swim', structure, noThresholds)[0].description).toBe('Set - 1:40/100m')
      expect(fitSteps('Swim', structure, noThresholds)[0].target_type).toBe('speed')
      expect(metricsOf('Swim', structure, noThresholds).durationSec).toBe(1200)
    }
  })

  it('is written with a time that cannot be read as metres', () => {
    const text = (durationSeconds: number) =>
      editorText('Swim', { steps: [{ type: 'Active', durationSeconds }] }, swimSettings)
    expect([600, 1500, 1800, 3600, 5400].map(text)).toEqual([
      '- 10m',
      '- 1500s',
      '- 1800s',
      '- 1h',
      '- 1h30m'
    ])
  })

  it('drops a written split when the athlete changes the pace', () => {
    const { structure } = generate('Swim', [{ ...swimSet, targetSplit: '1:40/100m' }], swimSettings)
    const pace = { value: 0.8, units: 'm/s' }
    const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(swimSettings)
    const edited = (step: any) =>
      normalizeStructuredWorkoutForPersistence(
        { steps: [step] },
        {
          refs: swimSettings,
          workoutType: 'Swim',
          targetPolicy,
          targetFormatPolicy,
          manualEdit: { previous: structure }
        }
      ).steps[0]
    expect(edited({ ...structure.steps[0], pace })).not.toHaveProperty('targetSplit')
    expect(edited(structure.steps[0])).toHaveProperty('targetSplit')
  })
})

describe('an import from before prescribedBy', () => {
  const steps = () => [
    { distance: 2000, duration: 600, hr: { value: 145, units: 'bpm' } },
    { duration: 600, hr: { value: 120, units: 'bpm' } }
  ]
  const withoutField = (structure: any) => ({
    ...structure,
    steps: structure.steps.map(({ prescribedBy: _prescribedBy, ...step }: any) => step)
  })

  it('stays planned by distance everywhere', () => {
    const old = withoutField(importWorkout('Run', steps()))
    const stored = JSON.stringify(old)
    expect(garminSteps('Run', old, settings)[0]).toMatchObject({
      durationType: 'DISTANCE',
      durationValue: 2000
    })
    expect(fitSteps('Run', old, settings)[0].duration_type).toBe('distance')
    expect(editorText('Run', old, settings)).toContain('2km')
    expect(JSON.stringify(old)).toBe(stored)

    const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(settings)
    const edited = normalizeStructuredWorkoutForPersistence(old, {
      refs: settings,
      workoutType: 'Run',
      targetPolicy,
      targetFormatPolicy,
      manualEdit: { previous: old }
    })
    expect(edited.steps[0]).toMatchObject({ prescribedBy: 'distance', distance: 2000 })
  })

  it('says nothing about steps that were made here', () => {
    const structure = { ...withoutField(importWorkout('Run', steps())), source: 'AI_GENERATION' }
    expect(garminSteps('Run', structure, settings)[0].durationType).toBe('TIME')
  })
})

describe('an open step typed on a run', () => {
  it.each(['- Rest 2m', '- Easy 10m', '- 5km', '4x\n  - 3m 4:10/km Pace\n  - Rest 2m'])(
    '%j gets no target',
    (text) => {
      const { structure } = save('Run', text, settings)
      expect(editorText('Run', structure, settings)).toBe(text)
      const template = { ...structure, source: 'TEMPLATE' }
      expect(editorText('Run', template, settings)).toBe(text)
      expect(garminSteps('Run', structure, settings).at(-1).targetType).toBe('OPEN')
      expect(fitSteps('Run', structure, settings).at(-1).target_type).toBe('open')
    }
  )

  it('is filled in for a generated run', () => {
    const steps = [{ type: 'Rest', durationSeconds: 120 }]
    expect(generate('Run', steps, settings).structure.steps[0].heartRate).toBeTruthy()
  })
})

describe('an exact heart rate', () => {
  const sport = { ...noThresholds, targetFormatPolicy: FORMATS.absolute }
  const text = (typed: string, profile: any, exact = false) =>
    editorText('Ride', save('Ride', typed, profile).structure, profile, exact)

  it('comes back in the editor as it was typed', () => {
    expect(text('- 20m 145bpm', sport, true)).toBe('- 20m 145bpm')
    expect(text('- 20m 140-148bpm', { ...settings, ...sport }, true)).toBe('- 20m 140-148bpm')
    expect(text('- 20m Z2 HR', sport, true)).toBe('- 20m Z2 HR')
  })

  it('goes to Intervals.icu in a form that it reads', () => {
    expect(text('- 20m 145bpm', { ...settings, ...sport })).toBe('- 20m 85% LTHR')
    expect(text('- 20m 145bpm', sport)).toBe('- 20m Z2 HR')
  })
})

it.each([
  ['Rowing', 'rowing'],
  ['VirtualRow', 'rowing'],
  ['NordicSki', 'cross_country_skiing'],
  ['BackcountrySki', 'alpine_skiing'],
  ['Ski', 'generic'],
  ['Snowshoe', 'snowshoeing'],
  ['WeightTraining', 'training'],
  ['Golf', 'generic'],
  ['Active Recovery', 'cycling'],
  ['MountainBikeRide', 'cycling']
])('gives a FIT file of %s the sport %s', (type, sport) => {
  fitSteps(type, { steps: [{ type: 'Active', durationSeconds: 1800 }] }, settings)
  expect(fitMessages.find(({ name }) => name === 'workout')!.data.sport).toBe(sport)
})

it('has the length of a yard pool in a FIT file', () => {
  const { structure } = save('Swim', '20x\n  - 100yd 1:30/100yd', swimSettings)
  const steps = fitSteps('Swim', structure, swimSettings)
  expect(steps).toHaveLength(20)
  expect(steps[0].duration_value).toBe(9144)
})

it('has a share of the FTP for a run in a FIT file, not watts of cycling', () => {
  const steps = [{ type: 'Active', durationSeconds: 600, power: { value: 0.8, units: '%' } }]
  const window = (type: string, sport: any) => {
    const [step] = fitSteps(type, { steps }, sport)
    return [step.custom_target_value_low, step.custom_target_value_high]
  }
  expect(window('Run', { ftp: 250, isDefault: true })).toEqual([78, 82])
  expect(window('Run', { ftp: 300, types: ['Run'] })).toEqual([1230, 1250])
  expect(window('Ride', { ftp: 250, isDefault: true })).toEqual([1190, 1210])
})

it('sends a hike to a watch as a hike', () => {
  const steps = [{ type: 'Active', durationSeconds: 3600 }]
  const sportOf = (type: string) => {
    fitSteps(type, { steps }, settings)
    return fitMessages.find(({ name }) => name === 'workout')!.data.sport
  }
  expect(['Hike', 'Run', 'Ride', 'Swim'].map(sportOf)).toEqual([
    'hiking',
    'running',
    'cycling',
    'swimming'
  ])
})

describe('an edit of a swim', () => {
  const edit = (steps: any[], previous: any) => {
    const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(swimSettings)
    return normalizeStructuredWorkoutForPersistence(
      { steps },
      {
        refs: swimSettings,
        workoutType: 'Swim',
        targetPolicy,
        targetFormatPolicy,
        manualEdit: { previous }
      }
    ).steps
  }

  it.each(['- 100mtr 1:40/100m Pace RPE 7', '- 100mtr RPE 7 1:40/100m Pace'])(
    'keeps both the pace and the effort of %j',
    (text) => {
      const previous = save('Swim', '- 100m 1:40/100m Pace', swimSettings).structure
      const { structure } = save('Swim', text, swimSettings, previous)
      expect(structure.steps[0]).toMatchObject({ rpe: 7, pace: { rangeMps: { min: 1, max: 1 } } })
      expect(structure.steps[0].primaryTarget).toBe(text.includes('Pace RPE') ? 'pace' : 'rpe')
      expect(editorText('Swim', structure, swimSettings, true)).toBe(text)
    }
  )

  it.each([
    ['named', 'Easy', 'Fast'],
    ['unnamed', undefined, undefined]
  ])('keeps the time of each of two %s sets of the same distance', (_, easy, fast) => {
    const set = { type: 'Active', distance: 100 }
    const previous = {
      steps: [
        { ...set, name: easy, reps: 4, sendoffSeconds: 180 },
        { ...set, name: fast, reps: 8, sendoffSeconds: 110 }
      ]
    }
    const text = editorText('Swim', previous, swimSettings, true)
    expect(metricsOf('Swim', previous, swimSettings).durationSec).toBe(1600)
    expect(save('Swim', text, swimSettings, previous).metrics.durationSec).toBe(1600)
  })

  it('drops the written split when its pace is made relative, a zone, or removed', () => {
    const step = { ...swimSet, targetSplit: '1:40/100m' }
    const { structure } = generate('Swim', [step], swimSettings)
    const { pace: _pace, primaryTarget: _primary, ...open } = structure.steps[0]
    for (const pace of [{ value: 0.8, units: 'Pace' }, { value: 1, units: 'zone' }, undefined]) {
      const [edited] = edit([{ ...open, ...(pace && { pace }) }], structure)
      expect(edited).not.toHaveProperty('targetSplit')
      expect(Boolean(edited.pace)).toBe(Boolean(pace))
    }
  })

  it('keeps a split next to another pace that nobody changed', () => {
    const steps = [
      {
        type: 'Active',
        distance: 100,
        targetSplit: '1:40/100m',
        pace: { value: 0.9, units: 'm/s' }
      }
    ]
    expect(edit(steps, { steps })[0].targetSplit).toBe('1:40/100m')
  })
})

it.each(['CSS +10s/100m', 'CSS + 10 sec per 100m', '42.55s/50m', '-10s/100m', '10s/100m'])(
  'does not read %j as the pace of a swim',
  (targetSplit) => {
    expect(splitPaceTarget({ targetSplit })).toBeNull()
  }
)

it('tells the untouched imports, also in their oldest form', () => {
  expect(isIntervalsImport({ source: 'INTERVALS_IMPORT' })).toBe(true)
  expect(isIntervalsImport({ steps: [], zoneTimes: [] })).toBe(true)
  expect(isIntervalsImport({ steps: [], zoneTimes: [], source: 'MANUAL_EDIT' })).toBe(false)
  expect(isIntervalsImport({ steps: [] })).toBe(false)
  expect(isIntervalsImport(null)).toBe(false)
})

it('keeps sprint power through the editor, trainer and watch', () => {
  const { structure } = save('Ride', '- Sprint 10s 350%', settings)
  const options = { title: 'Sprint', description: '', type: 'Ride', structure, ftp: 250 }
  expect(editorText('Ride', structure, settings, true)).toContain('350%')
  expect(serializeCanonicalDownload({ ...options, format: 'erg' })).toContain('0.00\t875')
  const payload = serializeCanonicalForGarmin(options) as any
  expect(payload.segments[0].steps[0]).toMatchObject({ targetValueLow: 865, targetValueHigh: 885 })
})

it('keeps a progressive pace target when reopening the editor', () => {
  const text = '- Build 5m ramp 75-95% Pace'
  const first = save('Run', text, settings)
  const written = editorText('Run', first.structure, settings, true)
  expect(written).toBe(text)
  expect(save('Run', written, settings, first.structure).structure.steps[0].pace.ramp).toBe(true)
})

it('retains the secondary target of a ride through the editor', () => {
  const first = save('Ride', '- Steady 5m 150w 140bpm', settings)
  const written = editorText('Ride', first.structure, settings, true)
  const second = save('Ride', written, settings, first.structure)
  expect(first.structure.steps[0].power).toBeDefined()
  expect(second.structure.steps[0]).toMatchObject({
    power: first.structure.steps[0].power,
    heartRate: first.structure.steps[0].heartRate
  })
})

it('estimates the same load for a 250% sprint as its equivalent in watts', () => {
  const relative = save('Ride', '- Sprint 1m 250%', settings)
  const absolute = save('Ride', '- Sprint 1m 625w', settings)
  expect(relative.metrics.tss).toBe(absolute.metrics.tss)
  const imported = importWorkout('Ride', [{ duration: 60, power: { value: 250, units: '%ftp' } }])
  expect(metricsOf('Ride', imported, settings).tss).toBe(absolute.metrics.tss)
})

it('keeps the only swim pace instruction after a long Garmin step name', () => {
  const swim = { ...swimSet, name: 'A'.repeat(520), targetSplit: '1:40/100m', reps: 1 }
  const { structure } = generate('Swim', [swim], swimSettings)
  const [step] = garminSteps('Swim', structure, swimSettings)
  expect(step.description).toContain('1:40/100m')
  expect(step.description.length).toBeLessThanOrEqual(512)
})

it('keeps multiline ride cues within one step in the editor', () => {
  const cue = { type: 'Active', name: 'Climb 🚴\n- Stay seated', durationSeconds: 300 }
  const text = editorText('Ride', { steps: [cue] }, settings, true)
  const steps = WorkoutParser.parseIntervalsICU(text, { workoutType: 'Ride' })
  expect(steps).toHaveLength(1)
  expect(steps[0]).toMatchObject({ name: 'Climb 🚴 - Stay seated', durationSeconds: 300 })
})

it('retains an explicit zero watt recovery through the editor', () => {
  const rest = { type: 'Rest', durationSeconds: 60, power: { value: 0, units: 'w' } }
  const text = editorText('Ride', { steps: [rest] }, settings, true)
  const [step] = WorkoutParser.parseIntervalsICU(text, { workoutType: 'Ride' })
  expect(step?.power).toEqual(rest.power)
})

it('retains the effort alongside a power prescription when reopening the editor', () => {
  const cue = {
    type: 'Active',
    name: 'Under RPE 7',
    durationSeconds: 300,
    power: { value: 150, units: 'w' },
    rpe: 5
  }
  const text = editorText('Ride', { steps: [cue] }, settings, true)
  const [step] = WorkoutParser.parseIntervalsICU(text, { workoutType: 'Ride' })
  expect(step?.rpe).toBe(5)
  expect(step?.name).toBe(cue.name)
  expect(step?.power).toEqual(cue.power)
})

it.each(['Ride', 'Run'])('keeps the typed effort in a published %s cue', (type) => {
  const cue = '- Hard RPE 8 5m 110%'
  const first = save(type, cue, settings)
  const written = editorText(type, first.structure, settings)
  expect(written).toBe(cue)
  const edit = editorText(type, first.structure, settings, true)
  const second = save(type, edit, settings, first.structure)
  expect(editorText(type, second.structure, settings)).toBe(cue)
  expect(first.structure.steps[0].rpe).toBe(8)
  expect(second.structure.steps[0].rpe).toBe(8)
})

it.each(['200%', '250%', '300%', '350%', '625w'])(
  'rates five minutes at %s at the intensity cap',
  (power) => {
    const { metrics } = save('Ride', '- Sprint 5m ' + power, settings)
    expect(metrics.tss).toBe(27)
  }
)

it.each([0, null])('publishes the heart rate over a stored power of %s', (value) => {
  const step = {
    type: 'Active',
    durationSeconds: 300,
    power: { value },
    heartRate: { value: 0.6, units: 'LTHR' }
  }
  const profile = { ...settings, loadPreference: 'POWER_HR_PACE' }
  expect(editorText('Ride', { steps: [step] }, profile)).toBe('- 5m 60% LTHR')
})

it.each(['0%', '0w'])('reads %s beside a heart rate without inventing a rest', (power) => {
  const text = '- 5m ' + power + ' 75% LTHR'
  const [step] = WorkoutParser.parseIntervalsICU(text, { workoutType: 'Ride' })
  expect(step).toMatchObject({
    type: 'Active',
    power: { value: 0 },
    heartRate: { value: 0.75, units: 'LTHR' }
  })
  expect(step?.name).toBeUndefined()
  expect(editorText('Ride', { steps: [step] }, settings, true)).toBe(text)
  const [reversed] = WorkoutParser.parseIntervalsICU('- 5m 75% LTHR ' + power, {
    workoutType: 'Ride'
  })
  expect(reversed).toEqual(step)
  for (const type of ['Run', 'Ride']) {
    const { structure } = save(type, text, settings)
    expect(structure.steps[0]).toMatchObject({
      type: 'Active',
      power: { value: 0 },
      heartRate: { value: 0.75 }
    })
  }
})

it.each(['Recovery', 'Cooldown'])('keeps both typed run targets on %s', (name) => {
  const cue = '- ' + name + ' 3m 50% 75% LTHR'
  const first = save('Run', cue, settings)
  const text = editorText('Run', first.structure, settings, true)
  const second = save('Run', text, settings, first.structure)
  for (const { structure } of [first, second]) {
    expect(structure.steps[0]).toMatchObject({
      primaryTarget: 'heartRate',
      power: { value: 0.5 },
      heartRate: { value: 0.75 }
    })
  }
})

it('schedules relative targets without borrowing the author’s speeds or zone limits', async () => {
  const { scheduledStructure, buildTemplateStructureWriteData } =
    await import('../../../../server/utils/canonical-planned-workout-write')
  const steps = [
    { pace: { value: 0.8, units: 'Pace' } },
    { pace: { value: 2, units: 'pace_zone' } },
    { power: { value: 2, units: 'power_zone' } },
    { heartRate: { value: 2, units: 'hr_zone' } }
  ].map((target) => ({ type: 'Active', durationSeconds: 300, ...target }))
  const source = adaptStructuredWorkout(
    { steps },
    {
      source: 'TEMPLATE',
      zoneProfileSnapshot: createZoneProfileSnapshot({ ...settings, thresholdPace: 5 })
    }
  )
  const recipient = { paceZones: [{ min: 2, max: 3 }] }
  const { canonical } = buildTemplateStructureWriteData({
    structure: scheduledStructure(source, recipient),
    sportSettings: recipient,
    workoutType: 'Run'
  })
  const published = editorText('Run', canonical, recipient)
  expect(published.split('\n')).toEqual(['- 5m 80% Pace', '- 5m Z2 Pace', '- 5m Z2', '- 5m Z2 HR'])
  expect(canonical.steps[0].pace).not.toHaveProperty('rangeMps')
  expect(canonical.steps[1].pace).not.toHaveProperty('rangeMps')
  const { buildCanonicalPlannedWorkoutWriteData } =
    await import('../../../../server/utils/canonical-planned-workout-write')
  const ramp = adaptStructuredWorkout(
    {
      steps: [
        {
          type: 'Active',
          durationSeconds: 300,
          pace: { units: 'Pace', range: { start: 0.6, end: 0.8 }, ramp: true }
        }
      ]
    },
    { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot(settings) }
  )
  const saved = buildCanonicalPlannedWorkoutWriteData({
    source: 'MANUAL_EDIT',
    workoutType: 'Run',
    structure: scheduledStructure(ramp, recipient)
  })
  expect(editorText('Run', saved.canonical, recipient)).toBe('- 5m ramp 60-80% Pace')
})

it('keeps a descending heart rate ramp in beats per minute', () => {
  const cue = '- Build 10m ramp 155-125bpm'
  const first = save('Run', cue, settings)
  const text = editorText('Run', first.structure, settings, true)
  expect(text).toBe(cue)
  const second = save('Run', text, settings, first.structure)
  expect(second.structure.steps[0].heartRate).toEqual(first.structure.steps[0].heartRate)
  expect(second.structure.steps[0].heartRate.ramp).toBe(true)
})

it('retains the cadence bounds from text and from Intervals', () => {
  const cue = '- Spin 1m 50% 75-85rpm'
  const { structure } = save('Ride', cue, settings)
  const range = { start: 75, end: 85 }
  expect(structure.steps[0]).toMatchObject({ name: 'Spin', cadence: 80, cadenceRange: range })
  expect(editorText('Ride', structure, settings, true)).toBe(cue)
  for (const cadence of [range, { range }]) {
    const imported = importWorkout('Ride', [{ duration: 60, cadence }])
    expect(imported.steps[0]).toMatchObject({ cadence: 80, cadenceRange: range })
  }
  const [watch] = garminSteps(
    'Ride',
    { steps: [{ type: 'Active', durationSeconds: 60, cadenceRange: { start: 75, end: 95 } }] },
    settings
  )
  expect(watch).toMatchObject({ targetValueLow: 75, targetValueHigh: 95 })
})

it('leaves stored secondary efforts and multiline names unchanged for publication', () => {
  const step = {
    type: 'Active',
    name: 'Spin\n- Stay seated',
    durationSeconds: 300,
    power: { value: 0.8, units: '%' },
    rpe: 5
  }
  expect(editorText('Ride', { steps: [step] }, settings)).toBe('- Spin\n- Stay seated 5m 80%')
})

it.each(['Run', 'Swim'])('never turns a single %s pace into a ramp name', (type) => {
  const sport = type === 'Swim' ? swimSettings : settings
  for (const section of ['Warmup', 'Cooldown']) {
    let saved = save(type, section + '\n- 10m ramp 70% Pace', sport)
    for (let i = 0; i < 3; i++) {
      const text = editorText(type, saved.structure, sport, true)
      expect(text).not.toContain('ramp')
      expect(text).toContain('70% Pace')
      saved = save(type, text, sport, saved.structure)
    }
  }
})

it('never treats an unresolved pace share as a device or distance speed', async () => {
  const { scheduledStructure } =
    await import('../../../../server/utils/canonical-planned-workout-write')
  const { inferStepSpeedMps, targetDistanceStepSeconds } =
    await import('../../../../shared/planned-step-distance')
  const [parsed] = WorkoutParser.parseIntervalsICU('- 400mtr 80% Pace', { workoutType: 'Swim' })
  expect(
    targetDistanceStepSeconds(parsed, { refs: { thresholdPace: 0 }, workoutType: 'Swim' })
  ).toBeNull()
  const source = adaptStructuredWorkout(
    {
      steps: [{ value: 0.8 }, { range: { start: 0.7, end: 0.9 } }].map((target) => ({
        type: 'Active',
        distance: 400,
        pace: { ...target, units: 'Pace' }
      }))
    },
    { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot(settings) }
  )
  const structure = scheduledStructure(source, {}) as any
  const options = { title: 'Run', description: '', type: 'Run', structure }
  expect(garminSteps('Run', structure, {}).map((step) => step.targetType)).toEqual(['OPEN', 'OPEN'])
  for (const step of structure.steps) {
    const refs = { thresholdPace: 0 }
    expect(inferStepSpeedMps(step, refs, ['pace'])).toBeNull()
    expect(targetDistanceStepSeconds(step, { refs, workoutType: 'Swim' })).toBeNull()
  }
  fitMessages.length = 0
  serializeCanonicalDownload({ ...options, format: 'fit' })
  expect(
    fitMessages.filter((m) => m.name === 'workout_step').map((m) => m.data.target_type)
  ).toEqual(['open', 'open'])
  for (const format of ['erg', 'mrc', 'zwo'] as const) {
    expect(() => serializeCanonicalDownload({ ...options, format })).toThrow()
  }
})

it.each(['Ride', 'Rowing', 'Run'])(
  'preserves both recovery targets under either primary for %s',
  (type) => {
    for (const primaryMetric of ['power', 'heartRate']) {
      const sport = { ...settings, targetPolicy: { primaryMetric, strictPrimary: true } }
      const saved = save(type, '- Recovery 3m 50% 75% LTHR', sport)
      expect(saved.structure.steps[0]).toMatchObject({
        primaryTarget: primaryMetric,
        heartRate: { value: 0.75 },
        power: { value: 0.5 }
      })
    }
  }
)

it.each([
  ['Z2 - 90rpm', { power: { value: 2 } }],
  ['RPE 7 - 90rpm', { rpe: 7 }],
  ['Block 12 - 90rpm', { name: 'Block 12' }]
] as const)('leaves the number before cadence in %s alone', (cue, target) => {
  const [step] = WorkoutParser.parseIntervalsICU('- 10m ' + cue, { workoutType: 'Ride' })
  expect(step).toMatchObject({ cadence: 90, ...target })
  expect(step).not.toHaveProperty('cadenceRange')
})

it('keeps an active zero power step active', () => {
  const original = {
    steps: [{ type: 'Active', durationSeconds: 180, power: { value: 0, units: '%' } }]
  }
  const text = editorText('Ride', original, settings, true)
  expect(save('Ride', text, settings, original).structure.steps[0]).toMatchObject({
    type: 'Active',
    power: { value: 0 }
  })
})

it.each(['0% 80% Pace', '80% Pace 0%'])('keeps the pace beside zero power in %s', (cue) => {
  const saved = save('Run', '- 5m ' + cue, settings)
  const text = editorText('Run', saved.structure, settings, true)
  expect(text).toContain('0% 80% Pace')
  expect(save('Run', text, settings, saved.structure).structure.steps[0]).toMatchObject({
    pace: { relativeToThreshold: { min: 0.8, max: 0.8 } },
    power: { value: 0 }
  })
})

it('leaves a 0% incline in the cue without prescribing power', () => {
  const [step] = WorkoutParser.parseIntervalsICU('- 10m 0% incline', { workoutType: 'Run' })
  expect(step?.power).toBeUndefined()
  expect(step?.name).toBe('0% incline')
})

it('retains the ramp on a progressive warmup pace', () => {
  const saved = save('Run', 'Warmup\n- 10m ramp 70-90% Pace', settings)
  expect(saved.structure.steps[0]?.pace?.ramp).toBe(true)
  expect(editorText('Run', saved.structure, settings, true)).toContain('ramp 70-90% Pace')
})

it.each(['ramp 155-125bpm', 'ramp 90-70% LTHR'])('keeps a power range beside %s', (hr) => {
  const saved = save('Ride', '- Build 5m 50-70% ' + hr, settings)
  expect(saved.structure.steps[0]).toMatchObject({
    power: { range: { start: 0.5, end: 0.7 } },
    heartRate: { ramp: true }
  })
  expect(editorText('Ride', saved.structure, settings, true)).toContain('50-70% ' + hr)
})

it('keeps watts in the editor when effort is primary', () => {
  const sport = { ...settings, targetPolicy: { primaryMetric: 'rpe', strictPrimary: true } }
  const stored = {
    steps: [{ type: 'Active', durationSeconds: 180, power: { value: 200, units: 'w' }, rpe: 8 }]
  }
  expect(editorText('Ride', stored, sport, true)).toBe('- 3m 200w RPE 8')
})

function storedSteps(type: string, sport: any) {
  const power = !['Swim', 'Strength'].includes(type)
  const pace = !['Ride', 'Strength'].includes(type)
  const hr = type !== 'Strength'
  const order = resolveWorkoutTargeting(sport).targetPolicy.fallbackOrder
  const step = (targets: object, type = 'Active') => ({
    type,
    durationSeconds: 180,
    ...targets,
    primaryTarget: order.find((key) => key in targets)
  })
  const share = { value: 0.8, units: 'Pace' }
  const pulse = { value: 0.75, units: 'LTHR' }
  const range = { start: 0.7, end: 0.9 }
  return [
    step(
      pace
        ? { pace: { range, units: 'Pace', ramp: true } }
        : power
          ? { power: { range, units: '%', ramp: true } }
          : { rpe: 3 },
      'Warmup'
    ),
    step({ rpe: 7 }),
    ...(power
      ? [
          step({ power: { value: 0, units: '%' } }),
          step({ power: { value: 200, units: 'w' }, rpe: 8 }),
          step({ power: { value: 2, units: 'power_zone' }, cadence: 90 }),
          step({
            power: { range, units: '%' },
            heartRate: { range: { start: 155, end: 125 }, units: 'bpm', ramp: true }
          }),
          step({
            power: { value: 0.8, units: '%' },
            cadence: 80,
            cadenceRange: { start: 75, end: 85 }
          })
        ]
      : []),
    ...(hr
      ? [
          step({ heartRate: { value: 136, units: 'bpm' } }),
          step({ heartRate: { value: 0.8, units: 'HR' } }),
          step({ heartRate: { value: 2, units: 'hr_zone' } }),
          step({ heartRate: { range, units: 'LTHR', ramp: true } })
        ]
      : []),
    ...(pace
      ? [
          step({ pace: { value: 2, units: 'pace_zone' } }),
          step({ pace: { value: type === 'Swim' ? 1 : 4, units: 'm/s' } }),
          step({ pace: { range, units: 'Pace', ramp: true } }),
          step({ pace: share, heartRate: pulse }),
          step({ pace: share, rpe: 6 }),
          ...(power
            ? [
                step({ power: { value: 0, units: '%' }, pace: share }),
                step({ power: { value: 0.75, units: '%' }, pace: share }),
                step({ power: { value: 0.75, units: '%' }, pace: { value: 4, units: 'm/s' } })
              ]
            : [])
        ]
      : []),
    {
      type: 'Repeat',
      reps: 3,
      steps: [
        step({ rpe: 6 }),
        step(
          power
            ? { power: { value: 0.5, units: '%' }, heartRate: pulse }
            : hr
              ? { heartRate: pulse }
              : { rpe: 2 },
          'Rest'
        )
      ]
    },
    step(pace ? { pace: share } : hr ? { heartRate: pulse } : { rpe: 2 }, 'Cooldown')
  ]
}

function targetShape(steps: any[]): any[] {
  const target = (t: any) => {
    if (!t) return null
    return {
      units: t.units,
      kind: t.kind,
      zone: t.zone,
      range: t.range,
      value: t.value,
      ramp: Boolean(t.ramp)
    }
  }
  return steps.map((step) =>
    step.steps?.length
      ? { reps: step.reps, steps: targetShape(step.steps) }
      : {
          type: step.type,
          duration: step.durationSeconds,
          primaryTarget: step.primaryTarget,
          power: target(step.power),
          heartRate: target(step.heartRate),
          pace: target(step.pace),
          rpe: step.rpe,
          cadence: step.cadence,
          cadenceRange: step.cadenceRange
        }
  )
}

it.each(['Ride', 'Run', 'Walk', 'Swim', 'Strength', 'Rowing'])(
  'keeps stored %s targets through three editor saves under each policy',
  (type) => {
    const formats = {
      ...FORMATS,
      maxHr: { heartRate: { mode: 'percentMaxHr' }, cadence: { mode: 'none' } },
      cadence: { cadence: { mode: 'rpmRange' } }
    }
    for (const primaryMetric of ['power', 'heartRate', 'pace', 'rpe']) {
      for (const strictPrimary of [false, true]) {
        for (const allowMixedTargetsPerStep of [false, true]) {
          for (const [mode, targetFormatPolicy] of Object.entries(formats)) {
            const targetPolicy = {
              primaryMetric,
              strictPrimary,
              allowMixedTargetsPerStep,
              defaultTargetStyle: mode === 'cadence' ? 'value' : 'range'
            }
            const sport = {
              ...(type === 'Swim' ? swimSettings : settings),
              targetPolicy,
              targetFormatPolicy
            }
            let structure = adaptStructuredWorkout(
              { steps: storedSteps(type, sport) },
              {
                source: 'TEMPLATE',
                zoneProfileSnapshot: createZoneProfileSnapshot(sport)
              }
            )!
            const published = editorText(type, structure, sport)
            const targets = targetShape(structure.steps)
            let text = editorText(type, structure, sport, true)
            for (let pass = 1; pass <= 3; pass++) {
              const saved = save(type, text, sport, structure)
              const next = editorText(type, saved.structure, sport, true)
              const context = JSON.stringify({ targetPolicy, mode, pass }) + '\n' + text
              expect(targetShape(saved.structure.steps), context).toEqual(targets)
              expect(editorText(type, saved.structure, sport), context).toBe(published)
              if (pass > 1) {
                expect(next, context).toBe(text)
                expect(saved.structure.steps, context).toEqual(structure.steps)
              }
              structure = saved.structure
              text = next
            }
          }
        }
      }
    }
  }
)

it.each(['Run', 'Walk', 'Rowing'])('keeps power alongside a clock pace on a %s', (type) => {
  const stored = adaptStructuredWorkout(
    {
      steps: [
        {
          type: 'Active',
          durationSeconds: 600,
          power: { value: 0.75, units: '%' },
          pace: { value: 3.5, units: 'm/s' }
        }
      ]
    },
    { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot(settings) }
  )!
  const text = editorText(type, stored, settings, true)
  const saved = save(type, text, settings, stored)
  expect(saved.structure.steps[0]).toMatchObject({
    power: { value: 0.75, units: '%' },
    pace: { kind: 'absolute' },
    primaryTarget: 'pace'
  })
  expect(editorText(type, saved.structure, settings)).toBe(
    type === 'Rowing' ? '- 10m 2:23/500m Pace' : '- 10m 4:46/km Pace'
  )
})

it('keeps Ramp before the duration as a name', () => {
  const cue = '- Ramp 10m 75%'
  const saved = save('Ride', cue, settings)
  expect(editorText('Ride', saved.structure, settings, true)).toBe(cue)
})

it('reads 0% inclination as a cue', () => {
  const [step] = WorkoutParser.parseIntervalsICU('- 10m 0% inclination', { workoutType: 'Walk' })
  expect(step?.power).toBeUndefined()
  expect(step?.name).toBe('0% inclination')
})

it.each(['insert', 'delete'])('keeps units and zones after an earlier %s', (edit) => {
  const sport = { ...settings, targetFormatPolicy: FORMATS.zones }
  const steps = [
    { type: 'Active', durationSeconds: 180, rpe: 4 },
    {
      type: 'Active',
      primaryTarget: 'power',
      durationSeconds: 180,
      power: { value: 203, units: 'w' }
    },
    {
      type: 'Active',
      primaryTarget: 'heartRate',
      durationSeconds: 180,
      heartRate: { value: 2, units: 'hr_zone' }
    },
    {
      type: 'Active',
      primaryTarget: 'pace',
      durationSeconds: 180,
      pace: { value: 2, units: 'pace_zone' }
    }
  ]
  const original = adaptStructuredWorkout(
    { steps },
    { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot(sport) }
  )!
  const lines = editorText('Run', original, sport, true).split('\n')
  if (edit === 'insert') lines.unshift('- 1m RPE 5')
  else lines.shift()
  const saved = save('Run', lines.join('\n'), sport, original)
  expect(targetShape(saved.structure.steps.slice(-3))).toEqual(
    targetShape(original.steps.slice(-3))
  )
})

it.each(['Run', 'Walk', 'Rowing', 'Swim'])(
  'round-trips stored %s paces without receiver thresholds',
  async (type) => {
    const { scheduledStructure } =
      await import('../../../../server/utils/canonical-planned-workout-write')
    const sport = {
      ftp: 0,
      lthr: 0,
      maxHr: 0,
      thresholdPace: 0,
      powerZones: [],
      hrZones: [],
      paceZones: []
    }
    const source = adaptStructuredWorkout(
      { steps: storedSteps(type, sport) },
      {
        source: 'TEMPLATE',
        zoneProfileSnapshot: createZoneProfileSnapshot(type === 'Swim' ? swimSettings : settings)
      }
    )
    let structure = scheduledStructure(source, sport) as any
    const published = editorText(type, structure, sport)
    const expected = targetShape(structure.steps)
    let text = editorText(type, structure, sport, true)
    for (let pass = 1; pass <= 3; pass++) {
      const saved = save(type, text, sport, structure)
      expect(saved.structure.diagnostics ?? []).toEqual([])
      expect(targetShape(saved.structure.steps)).toEqual(expected)
      expect(editorText(type, saved.structure, sport)).toBe(published)
      const next = editorText(type, saved.structure, sport, true)
      if (pass > 1) {
        expect(next).toBe(text)
        expect(saved.structure.steps).toEqual(structure.steps)
      }
      structure = saved.structure
      text = next
    }
  }
)

it.each([
  { value: 0.8, units: 'Pace' },
  { value: 3.5, units: 'm/s' }
])('keeps an explicit power primary beside pace %j through an unchanged edit', (pace) => {
  const stored = adaptStructuredWorkout(
    {
      steps: [
        {
          type: 'Active',
          durationSeconds: 600,
          primaryTarget: 'power',
          power: { value: 0.75, units: '%' },
          pace
        }
      ]
    },
    { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot(settings) }
  )!
  const text = editorText('Run', stored, settings, true)
  const saved = save('Run', text, settings, stored)
  expect(saved.structure.steps[0].primaryTarget).toBe('power')
  expect(editorText('Run', saved.structure, settings)).toBe(editorText('Run', stored, settings))
})

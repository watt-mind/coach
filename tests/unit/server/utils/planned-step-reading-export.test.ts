import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  serializeCanonicalForProvider,
  type CanonicalExportOptions,
  type WorkoutExportDestination
} from '../../../../server/utils/canonical-workout-serializer'
import { buildWatchWorkout } from '../../../../server/utils/watch-workout'
import { resolveWorkoutChartSportSettings } from '../../../../app/utils/workoutChartContext'
import { toThresholdShare } from '../../../../app/utils/workout-target-share'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import { readPlannedSteps } from '../../../../shared/planned-step-reading'

const { messages } = vi.hoisted(() => ({ messages: [] as Array<{ name: string; data: any }> }))
vi.mock('@markw65/fit-file-writer', () => ({
  FitWriter: class {
    writeMessage(name: string, data: any) {
      messages.push({ name, data })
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
  powerZones: [
    { min: 0, max: 139 },
    { min: 140, max: 190 },
    { min: 191, max: 230 }
  ],
  hrZones: [
    { min: 0, max: 120 },
    { min: 121, max: 150 }
  ]
}

function send(
  destination: WorkoutExportDestination,
  structure: any,
  type = 'Ride',
  options: Partial<CanonicalExportOptions> = {}
): any {
  return serializeCanonicalForProvider({
    destination,
    title: 'Session',
    description: '',
    type,
    structure,
    liveSportSettings: settings,
    ...options
  })
}
const ride = (...steps: any[]) => ({ steps })
const active = (step: object) => ({ type: 'Active', durationSeconds: 60, ...step })
const garminSteps = (...args: [any, string?]) => send('garmin', ...args).segments[0].steps
function fitSteps(structure: any, type?: string) {
  messages.length = 0
  send('fit', structure, type)
  return messages.filter(({ name }) => name === 'workout_step').map(({ data }) => data)
}
const points = (file: string) =>
  file
    .split('[COURSE DATA]\r\n')[1]!
    .split('\r\n')
    .slice(0, -1)
    .map((line) => line.split('\t').map(Number))

beforeEach(() => {
  messages.length = 0
})

describe('targets without a unit', () => {
  it('reads 140 as bpm for a heart rate', () => {
    const structure = ride(active({ heartRate: { value: 140 } }))
    expect(garminSteps(structure)[0]).toMatchObject({ targetValueLow: 137, targetValueHigh: 143 })
    expect(fitSteps(structure)[0]).toMatchObject({
      custom_target_value_low: 237,
      custom_target_value_high: 243
    })
    expect(send('intervals', structure)).toContain('82% LTHR')
  })

  it('reads 80 as a percentage of the threshold heart rate, as nobody trains at 80 bpm', () => {
    const structure = ride(active({ heartRate: { value: 80 } }))
    expect(garminSteps(structure)[0]).toMatchObject({ targetValueLow: 133, targetValueHigh: 139 })
    expect(send('intervals', structure)).toContain('80% LTHR')
    expect(toThresholdShare({ value: 80 }, 'heartRate', settings).value).toBeCloseTo(0.8)
  })

  it('reads 200 as watts for a power, in every file and in the chart', () => {
    const structure = ride(active({ power: { value: 200 } }))
    expect(garminSteps(structure)[0]).toMatchObject({ targetValueLow: 190, targetValueHigh: 210 })
    expect(fitSteps(structure)[0]).toMatchObject({ custom_target_value_low: 1190 })
    expect(points(send('erg', structure))[0]).toEqual([0, 200])
    expect(points(send('mrc', structure))[0]).toEqual([0, 80])
    expect(send('zwo', structure)).toContain('Power="0.8"')
    expect(send('intervals', structure)).toContain('200w')
    expect(toThresholdShare({ value: 200 }, 'power', settings).value).toBeCloseTo(0.8)
  })
})

describe('the metric a run was planned by', () => {
  const step = active({ primaryTarget: 'power', power: { value: 1.1, units: '%' } })

  it.each(['TEMPLATE', 'INTERVALS_IMPORT', 'MANUAL_EDIT'])('stays the power for %s', (source) => {
    const structure = {
      schemaVersion: 1,
      source,
      targetUnits: {},
      zoneProfileSnapshot: {},
      steps: [step]
    }
    const text = send('intervals', structure, 'Run')
    expect(text).toContain('110%')
    expect(text).not.toMatch(/LTHR|Pace/)
  })
})

describe('zones of a workout without a generation snapshot', () => {
  const zoneProfileSnapshot = {
    power: {
      unit: 'watts',
      thresholdWatts: 200,
      ranges: [
        { min: 0, max: 109 },
        { min: 110, max: 150 }
      ]
    }
  }
  const structure = {
    zoneProfileSnapshot,
    steps: [active({ power: { value: 2, units: 'power_zone' } })]
  }
  const live = {
    ...settings,
    ftp: 300,
    powerZones: [
      { min: 0, max: 164 },
      { min: 165, max: 225 }
    ]
  }

  it.each([
    ['an open one follows the current settings', false, 165, 225, 0.55, 0.75],
    ['a done one keeps what it was planned with', true, 110, 150, 0.55, 0.75]
  ])('%s', (_name, completed, low, high, from, to) => {
    const workout = { type: 'Ride', completed, structuredWorkout: structure }
    const options = { workout, liveSportSettings: live }
    const [garmin] = send('garmin', structure, 'Ride', options).segments[0].steps
    expect(garmin).toMatchObject({ targetValueLow: low, targetValueHigh: high })
    expect(send('zwo', structure, 'Ride', options)).toContain(
      `PowerLow="${from}" PowerHigh="${to}"`
    )
    const chart = resolveWorkoutChartSportSettings(workout, live)
    expect(chart.powerZones[1]).toMatchObject({ min: low, max: high })
  })
})

describe('steps in a set with a target', () => {
  const power = { value: 1, units: '%' }

  it('leaves the rests open that a step carries', () => {
    const structure = ride({ reps: 2, power, steps: [active({ restSeconds: 60 })] })
    expect(send('zwo', structure).match(/<(SteadyState|FreeRide)/g)).toEqual([
      '<SteadyState',
      '<FreeRide',
      '<SteadyState',
      '<FreeRide'
    ])
    expect(fitSteps(structure).map((step) => step.target_type)).toEqual([
      'power',
      'open',
      'power',
      'open'
    ])
    expect(send('intervals', structure)).toMatch(/2x\n {2}- 1m 100%\n {2}- Rest 1m$/)
    expect(garminSteps(structure)[0].steps.map((step: any) => step.targetType)).toEqual([
      'POWER',
      'OPEN'
    ])
  })

  it('reaches the steps of a repeat inside a repeat', () => {
    const structure = ride({
      reps: 2,
      power: { value: 0.9, units: '%' },
      steps: [{ reps: 3, steps: [active({})] }]
    })
    expect(send('intervals', structure)).toContain('- 1m 90%')
    expect(send('zwo', structure).match(/Power="0.9"/g)).toHaveLength(6)
  })
})

describe('ramps', () => {
  const range = { start: 0.5, end: 1 }

  it('are read from the step as well as from its target', () => {
    const structure = ride(active({ ramp: true, power: { range, units: '%' } }))
    expect(points(send('erg', structure))).toEqual([
      [0, 125],
      [1, 250]
    ])
    expect(send('zwo', structure)).toContain('<Ramp')
    expect(send('intervals', structure)).toContain('ramp 50-100%')
  })

  it('are not made of the range of a cooldown that says it is steady', () => {
    const power = { range: { start: 0.4, end: 0.6 }, units: '%', ramp: false }
    const text = send('intervals', ride(active({ type: 'Cooldown', power })))
    expect(text).toContain('40-60%')
    expect(text).not.toContain('ramp')
  })
})

describe('a warm-up or cool-down range that does not say whether it is a ramp', () => {
  const power = { range: { start: 0.4, end: 0.6 }, units: '%' }
  const structure = ride(active({ type: 'Warmup', power }), active({ type: 'Cooldown', power }))

  it('is a ramp in every format, up and then down', () => {
    expect(points(send('erg', structure)).map(([, watts]) => watts)).toEqual([100, 150, 150, 100])
    expect(send('zwo', structure)).toMatch(
      /<Warmup [^>]*PowerLow="0.4" PowerHigh="0.6"[^]*<Cooldown [^>]*PowerLow="0.6" PowerHigh="0.4"/
    )
    const text = send('intervals', structure)
    expect(text).toContain('ramp 40-60%')
    expect(text).toContain('ramp 60-40%')
  })

  it('is steady when it comes from Intervals.icu, which marks its ramps', () => {
    const imported = { zoneTimes: [], ...structure }
    expect(points(send('erg', imported)).map(([, watts]) => watts)).toEqual([125, 125, 125, 125])
    expect(send('intervals', imported)).not.toContain('ramp')
  })
})

it('keeps a heart rate ramp in the text, also in the one for Intervals.icu', () => {
  const heartRate = { range: { start: 0.6, end: 0.7 }, units: 'LTHR', ramp: true }
  const structure = ride(active({ type: 'Warmup', heartRate }))
  const text = send('intervals', structure, 'Ride', { exactTargets: true })
  expect(WorkoutParser.parseIntervalsICU(text)[0]!.heartRate).toEqual(heartRate)
  expect(send('intervals', structure)).toContain('ramp 60-70% LTHR')
})

describe('lengths', () => {
  const power = { value: 0.75, units: '%' }

  it('counts durationSec in the timed files', () => {
    const structure = ride({ type: 'Active', durationSec: 600, power }, active({ power }))
    expect(points(send('erg', structure)).at(-1)![0]).toBe(11)
    expect(send('zwo', structure)).toContain('Duration="600"')
  })

  it.each(['zwo', 'rouvy', 'erg', 'mrc'] as const)('refuses a step without one for %s', (dest) => {
    const structure = ride({ type: 'Warmup', name: 'Lap', power }, active({ power }))
    expect(() => send(dest, structure)).toThrow('The step "Lap" has no length')
    expect(fitSteps(structure)[0].duration_type).toBe('open')
  })
})

it('writes power zones to ERG and MRC', () => {
  const structure = ride(active({ power: { value: 2, units: 'power_zone' } }))
  expect(points(send('erg', structure))[0]).toEqual([0, 165])
  expect(points(send('mrc', structure))[0]).toEqual([0, 66])
  const unknown = ride(active({ power: { value: 9, units: 'power_zone' } }))
  expect(() => send('erg', unknown)).toThrow('Set your power zones')
})

it('gives every kind of step its own intensity in FIT', () => {
  const types = ['Warmup', 'Interval', 'Recovery', 'Active', 'Rest', 'Cooldown', undefined]
  const steps = types.map((type) => ({ ...active({}), type }))
  expect(fitSteps({ steps }).map((step) => step.intensity)).toEqual([
    'warmup',
    'interval',
    'recovery',
    'active',
    'rest',
    'cooldown',
    'active'
  ])
})

it.each([
  { cadence: { value: 90 } },
  { cadence: { start: 85, end: 95 } },
  { cadence: { range: { start: 85, end: 95 } } },
  { cadenceRange: { start: 85, end: 95 } }
])('writes the cadence of %j as a number', (cadence) => {
  const structure = ride(active({ ...cadence, power: { value: 0.75, units: '%' } }))
  expect(send('zwo', structure)).toContain('Cadence="90"')
  expect(send('intervals', structure)).toContain('75% 90rpm')
  expect(garminSteps(structure)[0]).toMatchObject({ secondaryTargetValueHigh: 95 })
})

it('tells a swimmer the upper limit of the first heart rate zone', () => {
  const step = active({ distance: 91.44, heartRate: { value: 1, units: 'hr_zone' } })
  expect(garminSteps(ride(step), 'Swim')[0].description).toBe('<120 bpm')
})

it('sends the exercises of a ride along with its steps', () => {
  const structure = {
    steps: [active({ durationSeconds: 1200, power: { value: 0.75, units: '%' } })],
    exercises: [{ name: 'Squat', sets: 3, reps: '8', rest: '60s' }]
  }
  const text = send('intervals', structure)
  expect(text).toBe('- 20m 75%\n\nSquat\n3 sets x 8 reps\nRest: 60s')
  expect(send('intervals', structure, 'Ride', { exactTargets: true })).toBe('- 20m 75%')
  expect(send('intervals', structure, 'WeightTraining')).toMatch(/^- \*\*Squat/)
})

it('refuses a whole triathlon and a brick for bike files', () => {
  for (const type of ['Triathlon', 'Brick']) {
    expect(() => send('zwo', ride(active({})), type)).toThrow('take rides only')
    messages.length = 0
    send('fit', ride(active({})), type)
    expect(messages.find(({ name }) => name === 'workout')?.data.sport).toBe('generic')
  }
})

it('names cycling and a treadmill run on the watch', () => {
  const watch = (type: string) =>
    buildWatchWorkout({
      id: 'w',
      date: new Date('2026-06-01'),
      title: 'Session',
      type,
      structuredWorkout: ride(active({ cadence: 90 }))
    })!
  expect(watch('Cycling').activity).toBe('cycling')
  expect(watch('Cycling').blocks[0]!.steps[0]!.targets[0]?.metric).toBe('cadence')
  expect(watch('Treadmill').activity).toBe('running')
})

it('reads steps that were read before the same way, and leaves the stored ones alone', () => {
  const stored = [
    {
      reps: 2,
      power: [0.8, 0.9],
      steps: [active({ ramp: true, cadence: { value: 90 } }), { type: 'Rest', durationSec: 60 }]
    }
  ]
  const copy = structuredClone(stored)
  const once = readPlannedSteps(stored)
  expect(readPlannedSteps(once)).toEqual(once)
  expect(stored).toEqual(copy)
  expect(once[0].steps[1].power).toBeUndefined()
})

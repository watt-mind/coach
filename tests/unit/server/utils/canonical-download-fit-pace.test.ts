import { toCanonicalCadence } from '../../../../shared/cadence'
import FitParser from 'fit-file-parser'
import { describe, expect, it } from 'vitest'
import { serializeCanonicalDownload } from '../../../../server/utils/canonical-workout-serializer'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'

async function decode(type: string, steps: unknown[]) {
  const file = serializeCanonicalDownload({
    title: 'Intervals',
    description: '',
    format: 'fit',
    ftp: 250,
    structure: { steps },
    workout: { type }
  }) as Uint8Array
  return parse(file)
}

async function parse(file: Uint8Array) {
  const parser = new FitParser({ force: true })
  return (await parser.parseAsync(Buffer.from(file) as any)) as any
}

describe('FIT download targets', () => {
  it('writes a pace-only run as running with a speed window', async () => {
    const fit = await decode('Run', [
      {
        type: 'Active',
        durationSeconds: 300,
        pace: { range: { start: 3, end: 3.5 }, units: 'm/s' }
      }
    ])
    const step = fit.workout_step

    expect(fit.workout.sport).toBe('running')
    expect(step.target_type).toBe('speed')
    // custom_target_speed_* are stored as millimetres per second
    expect(step.custom_target_value_low).toBe(3000)
    expect(step.custom_target_value_high).toBe(3500)
    expect(step.duration_value).toBe(300_000)
  })

  it('writes a window around a single pace', async () => {
    const file = WorkoutConverter.toFIT({
      title: 'Steady',
      description: '',
      type: 'Run',
      steps: [{ type: 'Active', durationSeconds: 60, pace: { value: 4, units: 'm/s' } }]
    })

    expect((await parse(file)).workout_step).toMatchObject({
      target_type: 'speed',
      custom_target_value_low: 3920,
      custom_target_value_high: 4080
    })
  })

  it('writes an open target for a step without one', async () => {
    const file = WorkoutConverter.toFIT({
      title: 'Rest',
      description: '',
      type: 'Run',
      steps: [{ type: 'Rest', durationSeconds: 60 }]
    })
    const step = (await parse(file)).workout_step

    expect(step.target_type).toBe('open')
    expect(step.custom_target_value_low).toBe(0)
    expect(step.custom_target_value_high).toBe(0)
  })

  it('keeps a ride with power targets as cycling', async () => {
    const fit = await decode('Ride', [
      { type: 'Active', durationSeconds: 60, power: { value: 0.8, units: '%' } }
    ])

    expect(fit.workout.sport).toBe('cycling')
    expect(fit.workout_step).toMatchObject({
      target_type: 'power',
      custom_target_value_low: 1190,
      custom_target_value_high: 1210
    })
  })

  it.each([
    ['bpm', { value: 150, units: 'bpm' }, 247, 253],
    ['a bpm range', { range: { start: 140, end: 150 }, units: 'bpm' }, 240, 250],
    ['a share of the LTHR', { range: { start: 0.8, end: 0.9 }, units: 'LTHR' }, 236, 253],
    ['a share of the maximum', { range: { start: 0.7, end: 0.8 }, units: 'HR' }, 70, 80],
    ['a zone', { value: 2, units: 'hr_zone' }, 231, 245]
  ])('writes a heart rate target in %s', async (_name, heartRate, low, high) => {
    const file = serializeCanonicalDownload({
      title: 'Easy',
      description: '',
      format: 'fit',
      structure: { steps: [{ type: 'Active', durationSeconds: 600, heartRate }] },
      workout: { type: 'Run' },
      liveSportSettings: {
        lthr: 170,
        hrZones: [
          { min: 100, max: 130 },
          { min: 131, max: 145 }
        ]
      }
    }) as Uint8Array

    expect((await parse(file)).workout_step).toMatchObject({
      target_type: 'heart_rate',
      custom_target_value_low: low,
      custom_target_value_high: high
    })
  })

  it('refuses a heart rate target it cannot convert', async () => {
    const heartRate = { value: 0.8, units: 'LTHR' }
    await expect(
      decode('Run', [{ type: 'Active', durationSeconds: 600, heartRate }])
    ).rejects.toThrow('Set your threshold heart rate')
  })

  it.each(['zwo', 'fit', 'mrc', 'erg'] as const)('refuses exercises as %s', (format) => {
    const download = () =>
      serializeCanonicalDownload({
        title: 'Squats',
        description: '',
        format,
        structure: { exercises: [{ name: 'Squat', sets: 3, reps: 5 }] },
        workout: { type: 'WeightTraining' }
      })
    expect(download).toThrow('list of exercises')
  })
})

it('writes UTF-8 workout and step names without splitting an emoji at the byte limit', async () => {
  const file = WorkoutConverter.toFIT({
    title: 'Vélo 🚴',
    description: '',
    type: 'Ride',
    steps: [{ name: 'Échauffement🚴', type: 'Warmup', durationSeconds: 30 }]
  })
  const decoded = await new FitParser({ force: false }).parseAsync(Buffer.from(file))
  expect(decoded.workout?.wkt_name).toBe('Vélo 🚴')
  expect(decoded.workout_step?.wkt_step_name).toBe('Échauffement')
})

it('exports a cadence-only step as a cadence target', async () => {
  const fit = await decode('Ride', [{ type: 'Active', durationSeconds: 30, cadence: 95 }])
  expect(fit.workout_step).toMatchObject({
    target_type: 'cadence',
    custom_target_value_low: 90,
    custom_target_value_high: 100
  })
})

it('writes running cadence per leg and reads it back in steps per minute', async () => {
  const fit = await decode('Run', [{ type: 'Active', durationSeconds: 60, cadence: 180 }])
  const step = fit.workout_step
  expect(step.target_type).toBe('cadence')
  const low = step.custom_target_value_low
  const high = step.custom_target_value_high
  expect([low, high]).toEqual([88, 92])
  expect(toCanonicalCadence((low + high) / 2, true)).toBe(180)
})

it('writes the actual cadence range instead of a window around the midpoint', async () => {
  const fit = await decode('Ride', [
    { type: 'Active', durationSeconds: 60, cadenceRange: { start: 75, end: 95 } }
  ])
  expect(fit.workout_step).toMatchObject({
    target_type: 'cadence',
    custom_target_value_low: 75,
    custom_target_value_high: 95
  })
})

it.each([
  [{ cadence: 90 }, 88, 92],
  [{ cadenceRange: { start: 110, end: 130 } }, 55, 65],
  [{ cadenceRange: { start: 75, end: 95 } }, 75, 95],
  [{ cadenceRange: { start: 150, end: 190 } }, 75, 95]
] as const)('writes a running cadence only once per leg for %j', async (target, low, high) => {
  const fit = await decode('Run', [{ type: 'Active', durationSeconds: 60, ...target }])
  expect(fit.workout_step).toMatchObject({
    custom_target_value_low: low,
    custom_target_value_high: high
  })
})

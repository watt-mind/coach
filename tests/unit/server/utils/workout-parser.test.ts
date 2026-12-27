import { describe, expect, it } from 'vitest'
import { applyTargetFormatPolicyToStep } from '../../../../trigger/utils/workout-targeting'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'
import { computeStructuredWorkoutMetrics } from '../../../../server/utils/structured-workout-persistence'
import { WorkoutParser } from '../../../../server/utils/workout-parser'

describe('WorkoutParser', () => {
  it('preserves warmup type for low-intensity warmup steps', () => {
    const steps = WorkoutParser.parseIntervalsICU('Warmup\n- Easy spin 5m 50%', {
      workoutType: 'Ride'
    })

    expect(steps[0]?.type).toBe('Warmup')
    expect(steps[0]?.name).toBe('Easy spin')
    expect(steps[0]?.power).toMatchObject({
      value: 0.5,
      units: '%'
    })
  })

  it('preserves cooldown type for low-intensity cooldown steps', () => {
    const steps = WorkoutParser.parseIntervalsICU('Cooldown\n- Easy roll 5m 45%', {
      workoutType: 'Ride'
    })

    expect(steps[0]?.type).toBe('Cooldown')
    expect(steps[0]?.name).toBe('Easy roll')
    expect(steps[0]?.power).toMatchObject({
      value: 0.45,
      units: '%'
    })
  })

  it('preserves explicit ramp markers on parsed range steps', () => {
    const steps = WorkoutParser.parseIntervalsICU('Warmup\n- 10m ramp 50-70%', {
      workoutType: 'Ride'
    })

    expect(steps[0]?.type).toBe('Warmup')
    expect(steps[0]?.power).toMatchObject({
      range: { start: 0.5, end: 0.7 },
      ramp: true,
      units: '%'
    })
  })

  it('parses Intervals meter distance tokens using mtr', () => {
    const steps = WorkoutParser.parseIntervalsICU('Main Set\n- 400mtr Easy Z1 Pace', {
      workoutType: 'Swim'
    })

    expect(steps[0]?.distance).toBe(400)
    // "Z1 Pace" is a zone target and no longer part of the name
    expect(steps[0]?.name).toBe('Easy')
    expect(steps[0]?.pace).toEqual({ value: 1, units: 'pace_zone' })
  })

  it.each([
    ['200m at 1:40/100m', 200, { value: 1, units: 'm/s' }, undefined],
    ['Pull 400m 2:00 /100m', 400, { value: 0.8333, units: 'm/s' }, 'Pull'],
    ['100m @ 1:40-2:05/100m', 100, { range: { start: 0.8, end: 1 }, units: 'm/s' }, undefined],
    ['200yd at 1:40/100yd', 182.88, { value: 0.9144, units: 'm/s' }, undefined],
    ['100 yards at 1:40/100yd', 91.44, { value: 0.9144, units: 'm/s' }, undefined],
    ['200y at 1:40/100yd', 182.88, { value: 0.9144, units: 'm/s' }, undefined],
    ['200m 1:40 per 100yd', 200, { value: 0.9144, units: 'm/s' }, undefined]
  ])('reads the split of the swim step %s', (text, distance, pace, name) => {
    const [step] = WorkoutParser.parseIntervalsICU(`- ${text}`, { workoutType: 'Swim' })
    expect(step).toMatchObject({ distance, pace })
    expect(step!.durationSeconds).toBeUndefined()
    expect(step!.name).toBe(name)
  })

  it('gives a swim with a split the time that follows from it', () => {
    const steps = WorkoutParser.parseIntervalsICU('- 200m at 1:40/100m', { workoutType: 'Swim' })
    const { durationSec } = computeStructuredWorkoutMetrics(
      { steps },
      {
        refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
        fallbackOrder: ['pace'],
        workoutType: 'Swim'
      }
    )
    expect(durationSec).toBe(200)
  })

  it.each([
    ['1h15m', 4500],
    ['1m30s', 90],
    ['1h10m30s', 4230],
    ['1h', 3600],
    ['90s', 90]
  ])('parses the duration token %s', (token, seconds) => {
    const [step] = WorkoutParser.parseIntervalsICU(`- Endurance ${token} 65%`)

    expect(step?.durationSeconds).toBe(seconds)
    expect(step?.name).toBe('Endurance')
    expect(step?.power).toMatchObject({ value: 0.65, units: '%' })
  })

  it.each(['4x', '- 4x', '- 4 x'])('reads %j as a repeat of the steps below it', (header) => {
    const steps = WorkoutParser.parseIntervalsICU(
      `- Warmup 10m 50%\n${header}\n  - 1m 100%\n  - 1m 50%\n- Cooldown 5m 40%`
    )

    expect(steps).toHaveLength(3)
    expect(steps[1]).toMatchObject({
      reps: 4,
      steps: [{ durationSeconds: 60 }, { durationSeconds: 60 }]
    })
  })

  it('parses watt ranges', () => {
    const [step] = WorkoutParser.parseIntervalsICU('- Tempo 20m 200-220w 90rpm')

    expect(step?.name).toBe('Tempo')
    expect(step?.cadence).toBe(90)
    expect(step?.power).toEqual({ range: { start: 200, end: 220 }, ramp: false, units: 'w' })
  })

  it('reads back the text the Intervals serializer writes', () => {
    const steps = [
      {
        type: 'Active',
        name: 'Endurance',
        durationSeconds: 4500,
        power: { value: 180, units: 'w' }
      },
      {
        type: 'Active',
        name: 'Tempo',
        durationSeconds: 90,
        power: { range: { start: 200, end: 220 }, units: 'w' }
      }
    ]
    const text = WorkoutConverter.toIntervalsICU({ title: 'Ride', type: 'Ride', steps } as any)

    expect(WorkoutParser.parseIntervalsICU(text, { workoutType: 'Ride' })).toMatchObject(steps)
  })

  it.each([
    ['power', { value: 2, units: 'power_zone' }, 'Ride'],
    ['power', { range: { start: 2, end: 3 }, units: 'power_zone' }, 'Ride'],
    ['heartRate', { value: 2, units: 'hr_zone' }, 'Run'],
    ['pace', { value: 2, units: 'pace_zone' }, 'Run'],
    ['pace', { value: 4, units: 'm/s' }, 'Run'],
    ['pace', { range: { start: 4, end: 4.1667 }, units: 'm/s' }, 'Run']
  ] as const)('reads back a serialized %s target %j', (metric, target, type) => {
    const steps = [{ type: 'Active', name: 'Z2 Endurance', durationSeconds: 600, [metric]: target }]
    const text = WorkoutConverter.toIntervalsICU({ title: 't', type, steps } as any)
    const [step] = WorkoutParser.parseIntervalsICU(text, { workoutType: type })

    expect(step).toMatchObject({ name: 'Z2 Endurance', durationSeconds: 600, [metric]: target })
    expect(step?.distance).toBeUndefined()
  })

  it.each([
    [{ range: { start: 0.7, end: 0.8 }, units: 'HR' }],
    [{ value: 0.8, units: 'HR' }],
    [{ range: { start: 0.7, end: 0.8 }, units: 'LTHR' }]
  ])('reads back a relative heart rate target %j', (heartRate) => {
    const steps = [{ type: 'Active', name: 'Threshold', durationSeconds: 600, heartRate }]
    const text = WorkoutConverter.toIntervalsICU({ title: 't', type: 'Run', steps } as any)

    expect(WorkoutParser.parseIntervalsICU(text, { workoutType: 'Run' })).toMatchObject(steps)
  })

  it.each(['- Threshold 10m 90%', '- Threshold 90% 10m'])(
    'reads "%s" as a share of FTP',
    (line) => {
      const [step] = WorkoutParser.parseIntervalsICU(line, { workoutType: 'Ride' })

      expect(step).toMatchObject({ name: 'Threshold', power: { value: 0.9, units: '%' } })
      expect(step?.heartRate).toBeUndefined()
    }
  )

  it('lets the label behind a percentage win over the step name', () => {
    const [step] = WorkoutParser.parseIntervalsICU('- HR check 10m 90% Pace', {
      workoutType: 'Run'
    })

    expect(step?.pace).toEqual({ value: 0.9, units: 'Pace' })
    expect(step?.heartRate).toBeUndefined()
  })

  it('keeps a zone in front of the duration as part of the name', () => {
    const [step] = WorkoutParser.parseIntervalsICU('- Z2 HR Endurance 10m Z3 HR Z2', {
      workoutType: 'Run'
    })

    expect(step?.name).toBe('Z2 Endurance')
    expect(step?.heartRate).toEqual({ value: 3, units: 'hr_zone' })
    expect(step?.power).toEqual({ value: 2, units: 'power_zone' })
  })

  it('does not read an m/s pace written without a space as a duration or distance', () => {
    const [step] = WorkoutParser.parseIntervalsICU('- 1km 4.00-4.20m/s', { workoutType: 'Run' })

    expect(step?.distance).toBe(1000)
    expect(step?.durationSeconds).toBeUndefined()
    expect(step?.pace).toEqual({ range: { start: 4, end: 4.2 }, units: 'm/s' })
  })

  it('keeps the ramp of a watt range and both ends of a bpm range', () => {
    const power = { range: { start: 150, end: 250 }, ramp: true, units: 'w' }
    const text = WorkoutConverter.toIntervalsICU({
      title: 't',
      type: 'Ride',
      steps: [{ type: 'Active', name: 'Build', durationSeconds: 600, power }]
    } as any)

    expect(WorkoutParser.parseIntervalsICU(text)[0]?.power).toEqual(power)
    expect(WorkoutParser.parseIntervalsICU('- 10m 140-150bpm')[0]?.heartRate).toEqual({
      range: { start: 140, end: 150 },
      units: 'bpm'
    })
  })

  // Saving the editor text runs the parsed steps through the athlete's target formats
  const zones = [
    { min: 100, max: 130 },
    { min: 131, max: 150 }
  ]
  const paceZones = [
    { min: 2, max: 2.9 },
    { min: 3, max: 3.5 }
  ]
  it.each(['zone', 'percent'] as const)('keeps zone and m/s targets on save (%s)', (format) => {
    const save = (step: any, thresholdPace: number) => {
      applyTargetFormatPolicyToStep(
        step,
        {
          heartRate: { mode: format === 'zone' ? 'zone' : 'percentLthr' },
          pace: { mode: format === 'zone' ? 'zone' : 'percentPace' },
          power: { mode: 'percentFtp' },
          cadence: { mode: 'none' }
        } as any,
        {
          ftp: 250,
          lthr: 170,
          maxHr: 190,
          thresholdPace,
          hrZones: zones,
          powerZones: [],
          paceZones
        }
      )
      return step
    }

    const heartRate = save({ heartRate: { value: 2, units: 'hr_zone' } }, 4).heartRate
    const pace = save({ pace: { value: 2, units: 'pace_zone' } }, 4).pace
    if (format === 'zone') {
      expect(heartRate).toEqual({ value: 2, units: 'hr_zone' })
      expect(pace).toMatchObject({ range: { start: 3, end: 3.5 }, units: 'm/s' })
    } else {
      expect(heartRate).toMatchObject({ range: { start: 131 / 170, end: 150 / 170 } })
      expect(pace).toMatchObject({ range: { start: 0.75, end: 0.875 }, units: 'Pace' })
    }
    expect(save({ pace: { value: 4, units: 'm/s' } }, 0).pace).toEqual({ value: 4, units: 'm/s' })
  })

  it.each([
    ['- 20m 5:00/km Pace', { value: 3.3333, units: 'm/s' }],
    ['- 20m 5:00-4:45/km Pace', { range: { start: 3.3333, end: 3.5088 }, units: 'm/s' }],
    ['- 20m 5:00/km-4:45/km', { range: { start: 3.3333, end: 3.5088 }, units: 'm/s' }],
    ['- 20m 4:45–5:00/km', { range: { start: 3.3333, end: 3.5088 }, units: 'm/s' }],
    ['- 20m 5:00 min/km - 4:45 min/km', { range: { start: 3.3333, end: 3.5088 }, units: 'm/s' }],
    ['- 20m 8:00/mile-7:30/mile', { range: { start: 3.3528, end: 3.5763 }, units: 'm/s' }],
    ['- 20m 8:00/mi', { value: 3.3528, units: 'm/s' }]
  ])('reads a pace in time per distance: %s', (text, pace) => {
    const [step] = WorkoutParser.parseIntervalsICU(text, { workoutType: 'Run' }) as any[]
    expect(step).toMatchObject({ durationSeconds: 1200, pace })
    expect(step.distance).toBeUndefined()
    expect(step.name || '').not.toMatch(/km|mi|:/)
  })

  it.each([
    ['Ride', '- 20m 200w 2:00/km', { power: { value: 200, units: 'w' } }],
    ['Run', '- Easy, slower than 5:00/km 20m 2.50-2.70 m/s', { name: 'Easy, slower than 5:00/km' }],
    ['Run', '- 5:00/km float 1m 95% LTHR', { name: '5:00/km float', heartRate: { value: 0.95 } }]
  ])('leaves a pace that is not a target in the text of a %s: %s', (workoutType, text, step) => {
    const [parsed] = WorkoutParser.parseIntervalsICU(text, { workoutType }) as any[]
    expect(parsed).toMatchObject(step)
    expect(parsed.pace?.value).toBeUndefined()
    if (parsed.pace) expect(parsed.pace.range).toEqual({ start: 2.5, end: 2.7 })
  })

  it.each([
    ['Strides 100m 5:00/km', { distance: 100, name: 'Strides' }],
    ['400m 90% Pace', { distance: 400 }],
    ['400m Z2 HR', { distance: 400 }],
    ['1mi 8:00/mi', { distance: 1609 }],
    ['Fast 10m 5:00/km', { durationSeconds: 600 }],
    ['90m 5:00/km', { durationSeconds: 5400 }],
    ['120m Z2', { durationSeconds: 7200 }],
    ['150m Z2 HR', { durationSeconds: 9000 }],
    ['10m with 100m strides 5:00/km', { durationSeconds: 600 }]
  ])('reads the length of the run step "%s"', (text, length) => {
    const [step] = WorkoutParser.parseIntervalsICU(`- ${text}`, { workoutType: 'Run' })
    expect(step).toMatchObject(length)
    expect(step).not.toHaveProperty('distance' in length ? 'durationSeconds' : 'distance')
  })

  it('reads a bare "400m" as minutes on a ride', () => {
    const [step] = WorkoutParser.parseIntervalsICU('- 400m Z2', { workoutType: 'Ride' })
    expect(step?.durationSeconds).toBe(24000)
  })

  it.each([6000, 7200, 9000, 12000, 24000])('reads back a run step of %d seconds', (seconds) => {
    const steps = [{ type: 'Active', durationSeconds: seconds, pace: { value: 4, units: 'm/s' } }]
    const text = WorkoutConverter.toIntervalsICU({ title: 't', type: 'Run', steps } as any)
    const [step] = WorkoutParser.parseIntervalsICU(text, { workoutType: 'Run' })
    expect(step).toMatchObject({ durationSeconds: seconds })
    expect(step?.distance).toBeUndefined()
  })

  it.each([
    [{ name: '400m fast', distance: 400, durationSeconds: 100 }, { distance: 400 }],
    [{ name: 'Build 5 min', durationSeconds: 600 }, { durationSeconds: 600 }],
    [{ name: 'Jog 15m', durationSeconds: 300 }, { durationSeconds: 300 }],
    [{ name: 'With 100m strides', durationSeconds: 1200 }, { durationSeconds: 1200 }],
    [{ name: '10 min easy', durationSeconds: 600 }, { durationSeconds: 600 }]
  ])('writes one length for the named step %j', (step, length) => {
    const steps = [{ type: 'Active', pace: { value: 4, units: 'm/s' }, ...step }]
    const text = WorkoutConverter.toIntervalsICU({ title: 't', type: 'Run', steps } as any)
    const [read] = WorkoutParser.parseIntervalsICU(text, { workoutType: 'Run' })
    expect(read, text).toMatchObject(length)
    expect(read).not.toHaveProperty('distance' in length ? 'durationSeconds' : 'distance')
  })
})

describe('a target in front of a heart rate range', () => {
  it.each(['HR', 'LTHR'])('keeps both next to a %s range', (label) => {
    const [step] = WorkoutParser.parseIntervalsICU(`- 10m 80% 75-85% ${label}`, {
      workoutType: 'Ride'
    })
    expect(step).toMatchObject({
      durationSeconds: 600,
      power: { value: 0.8, units: '%' },
      heartRate: { range: { start: 0.75, end: 0.85 }, units: label }
    })
    expect(step!.name).toBeFalsy()
  })
})

it.each(['Z2', 'Set 2', 'Zone 2'])('keeps %s separate from a pool length', (label) => {
  const [step] = WorkoutParser.parseIntervalsICU('- ' + label + ' 400m', { workoutType: 'Swim' })
  expect(step?.distance).toBe(400)
})

it.each(['1 500', '1 500', '1 500'])('reads a grouped pool distance of %s m', (amount) => {
  const [step] = WorkoutParser.parseIntervalsICU(`- ${amount} m 1:55/100m`, { workoutType: 'Swim' })
  expect(step?.distance).toBe(1500)
})

it.each(['1:30,5/100yd', '1:30.5/100 yards'])(
  'keeps the pace of a typed yard set at %s',
  (pace) => {
    const [step] = WorkoutParser.parseIntervalsICU('- 200yd ' + pace, { workoutType: 'Swim' })
    expect(step?.distance).toBe(182.88)
    expect(step?.pace?.value).toBeCloseTo(91.44 / 90.5, 4)
  }
)

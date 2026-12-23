import { describe, expect, it } from 'vitest'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'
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
    expect(steps[0]?.name).toBe('Easy Z1')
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
})

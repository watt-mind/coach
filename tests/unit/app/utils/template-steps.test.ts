import { describe, expect, it } from 'vitest'
import {
  convertOldTemplateSteps,
  setStepMinutes,
  convertStepsToType,
  createStepsConverter,
  newTemplateStep,
  percentLabel,
  setStepDistance,
  setStepMetric,
  setStepPercent,
  sportOfType,
  stepMetric,
  stepMinutes,
  stepPercents,
  templateMetrics
} from '../../../../app/utils/template-steps'

const stepPercent = (step: any) => stepPercents(step)?.start ?? null

describe('steps of a workout template', () => {
  it('reads the share of FTP in every form it is stored', () => {
    expect(stepPercent({ power: { value: 0.55 } })).toBe(55)
    expect(stepPercent({ power: { value: 0.9, units: '%ftp' } })).toBe(90)
    expect(stepPercent({ power: { value: 90, units: '%ftp' } })).toBe(90)
    expect(stepPercent({ power: { value: 72, units: '%' } })).toBe(72)
  })

  it('leaves other targets alone', () => {
    expect(stepPercent({ power: { value: 250, units: 'w' } })).toBeNull()
    expect(stepPercent({ power: { value: 250 } })).toBeNull()
    expect(stepPercent({ heartRate: { value: 150, units: 'bpm' } })).toBeNull()
    expect(stepPercent({ pace: { value: 4, units: 'm/s' } })).toBeNull()
    expect(stepPercent({ durationSeconds: 60 })).toBeNull()
  })

  it('always stores a share of FTP, at most 300 %', () => {
    const step: any = { power: { value: 90, units: '%ftp' } }
    setStepPercent(step, 95)
    expect(step.power).toEqual({ value: 0.95, units: '%ftp' })
    setStepPercent(step, 800)
    expect(stepPercent(step)).toBe(300)
  })

  it('stores seconds', () => {
    const step: any = { duration: 600 }
    setStepMinutes(step, 7.5)
    expect(step).toEqual({ duration: 450, durationSeconds: 450 })
    expect(stepMinutes(step)).toBe(7.5)
  })

  it('converts steps of the old editor once, and no others', () => {
    const steps: any[] = [
      { type: 'WORK', duration: 10, intensity: 80 },
      { type: 'Active', duration: 600, power: { value: 0.8 } }
    ]
    convertOldTemplateSteps(steps)
    convertOldTemplateSteps(steps)
    expect(steps[0]).toMatchObject({ type: 'Active', durationSeconds: 600, power: { value: 0.8 } })
    expect(steps[1]).toEqual({ type: 'Active', duration: 600, power: { value: 0.8 } })
  })
})

it('lets a typed time replace the distance, but not an emptied or equal one', () => {
  const step = () => ({ durationSeconds: 270, distance: 1000 }) as any
  const typed = step()
  setStepMinutes(typed, 5)
  expect(typed).toEqual({ durationSeconds: 300 })

  for (const minutes of [0, 4.5]) {
    const kept = step()
    setStepMinutes(kept, minutes)
    expect(kept.distance).toBe(1000)
  }
})

describe('the target of a template step', () => {
  const thresholds = { ftp: 250, lthr: 170, thresholdPace: 4 }
  const saved = (min: number, max = min) => ({
    metric: 'pace',
    kind: 'relative',
    relativeToThreshold: { min, max },
    rangeMps: { min: min * 4, max: max * 4 },
    range: { start: min * 4, end: max * 4 },
    units: 'm/s'
  })

  it('shows a single value that was saved as a narrow range, and saves it as one', () => {
    const step: any = { power: { range: { start: 0.98, end: 1.02 }, units: '%' } }
    expect(stepPercents(step)).toEqual({ start: 100, end: 100 })
    setStepPercent(step, 95)
    expect(step.power).toEqual({ value: 0.95, units: '%' })
  })

  it('edits each end of a range', () => {
    const step: any = { power: { range: { start: 0.5, end: 0.75 }, ramp: true, units: '%' } }
    setStepPercent(step, 80, 'end')
    expect(stepPercents(step)).toEqual({ start: 50, end: 80 })
    expect(step.power.ramp).toBe(true)
  })

  it('reads and writes a pace and a heart rate', () => {
    const run: any = { pace: saved(0.9), primaryTarget: 'pace' }
    expect(stepPercents(run)).toEqual({ start: 90, end: 90 })
    setStepPercent(run, 95)
    expect(run.pace).toEqual({ value: 0.95, units: 'Pace' })
    const heart: any = { heartRate: { value: 0.85, units: 'LTHR' } }
    expect(stepPercents(heart)?.start).toBe(85)
    expect(percentLabel(heart)).toBe('% LTHR')
  })

  it('starts with what the sport can be planned by', () => {
    expect(newTemplateStep('A', 'Ride', thresholds)).toMatchObject({
      durationSeconds: 600,
      power: { value: 0.8 }
    })
    expect(newTemplateStep('A', 'Run', thresholds).pace).toEqual({ value: 0.8, units: 'Pace' })
    expect(newTemplateStep('A', 'Swim', thresholds)).toMatchObject({
      distance: 400,
      pace: { value: 0.8 }
    })
    expect(stepMetric(newTemplateStep('A', 'Run', { lthr: 170 }))).toBe('hr')
    expect(stepMetric(newTemplateStep('A', 'Swim', null))).toBeNull()
    expect(stepMetric(newTemplateStep('A', 'WeightTraining', thresholds))).toBeNull()
    expect(templateMetrics('Swim')).toEqual(['pace', 'hr'])
    expect(sportOfType('Walk')).toBe('Running')
  })

  it('replaces the target when the kind changes', () => {
    const step: any = { power: { value: 0.9, units: '%' }, primaryTarget: 'power' }
    setStepMetric(step, 'hr')
    expect(step).toEqual({ heartRate: { value: 0.9, units: 'LTHR' }, primaryTarget: 'heartRate' })
    setStepMetric(step, null)
    expect(step).toEqual({})
  })

  it('keeps a range that was entered', () => {
    const step: any = { power: { range: { start: 0.88, end: 0.92 }, ramp: false, units: '%' } }
    expect(stepPercents(step)).toEqual({ start: 88, end: 92 })
    const edited: any = { power: { value: 0.88, units: '%' } }
    setStepPercent(edited, 92, 'end')
    expect(stepPercents(edited)).toEqual({ start: 88, end: 92 })
  })

  it('offers what the athlete has a threshold for, and power for a ride', () => {
    expect(templateMetrics('Run', { lthr: 170 })).toEqual(['hr'])
    expect(templateMetrics('Run', thresholds)).toContain('power')
    expect(templateMetrics('Ride', null)).toEqual(['power'])
  })

  it('converts watts, beats and speeds with the threshold', () => {
    const watts: any = { power: { range: { start: 200, end: 225 }, units: 'w' } }
    setStepMetric(watts, 'hr', thresholds)
    expect(watts.heartRate).toEqual({ range: { start: 0.8, end: 0.9 }, ramp: false, units: 'LTHR' })
    const pace: any = { pace: { range: { start: 3, end: 4 }, units: 'm/s' } }
    setStepMetric(pace, 'hr', thresholds)
    expect(stepPercents(pace)).toEqual({ start: 75, end: 100 })
  })

  it('goes to another sport and back without losing a target', () => {
    const steps = [
      { durationSeconds: 600, power: { value: 200, units: 'w' } },
      { distance: 1000, prescribedBy: 'distance', heartRate: { value: 150, units: 'bpm' } }
    ]
    const convert = createStepsConverter()
    const known = (type: string) => (type === 'Swim' ? null : thresholds)
    const swim = convert(steps, 'Ride', 'Swim', known)!
    expect(stepMetric(swim[0])).toBeNull()
    const run = convert(swim, 'Swim', 'Run', known)!
    expect(run[0].pace).toEqual({ value: 0.8, units: 'Pace' })
    expect(convert(run, 'Run', 'Ride', known)).toEqual(steps)

    const edited = convert(steps, 'Ride', 'Run', known)!
    setStepPercent(edited[0], 90)
    expect(convert(edited, 'Run', 'Ride', known)![0].power).toEqual({ value: 0.9, units: '%' })
  })

  it('leaves no target rather than an invented one', () => {
    const steps: any[] = [{ durationSeconds: 60, power: { value: 200, units: 'w' } }]
    convertStepsToType(steps, 'Ride', 'Run', thresholds, null)
    expect(stepMetric(steps[0])).toBeNull()
  })

  it('plans a coach template without the thresholds of anyone', () => {
    const nobodys = () => undefined
    expect(newTemplateStep('A', 'Run').pace).toEqual({ value: 0.8, units: 'Pace' })
    expect(newTemplateStep('A', 'Swim')).toMatchObject({ distance: 400, pace: { value: 0.8 } })

    const steps = [
      { durationSeconds: 600, power: { value: 0.9 } },
      { durationSeconds: 600, power: { value: 200, units: 'w' } },
      { durationSeconds: 600, heartRate: { value: 150, units: 'bpm' } }
    ]
    const swim = createStepsConverter()(steps, 'Ride', 'Swim', nobodys)!
    expect(swim[0].pace).toEqual({ value: 0.9, units: 'Pace' })
    // A swim has no power, and nobody knows what share of an FTP 200 W is
    expect(swim[1].pace).toEqual({ value: 0.8, units: 'Pace' })
    expect(swim[2].heartRate).toEqual({ value: 150, units: 'bpm' })

    const run = createStepsConverter()(steps, 'Ride', 'Run', nobodys)!
    expect(run[1].power).toEqual({ value: 200, units: 'w' })
  })

  it('fits the target of a repeat to another sport', () => {
    const steps: any[] = [{ power: { value: 1.1 }, steps: [{ durationSeconds: 60 }] }]
    convertStepsToType(steps, 'Ride', 'Swim', thresholds, thresholds)
    expect(steps[0]).toMatchObject({ pace: { value: 1.1, units: 'Pace' } })
    expect(steps[0].power).toBeUndefined()
  })

  it('fits the steps to another sport', () => {
    const steps: any[] = [
      { durationSeconds: 600, power: { value: 0.8 } },
      { steps: [{ durationSeconds: 60, power: { value: 1.1 } }] }
    ]
    convertStepsToType(steps, 'Ride', 'VirtualRide', thresholds)
    expect(steps[0].power).toBeDefined()
    convertStepsToType(steps, 'Ride', 'Swim', thresholds)
    expect(steps[0]).toMatchObject({ durationSeconds: 600, pace: { value: 0.8, units: 'Pace' } })
    expect(steps[0].power).toBeUndefined()
    expect(steps[1].steps[0].pace.value).toBe(1.1)
    setStepDistance(steps[0], 400)
    expect(steps[0].durationSeconds).toBeUndefined()
    convertStepsToType(steps, 'Swim', 'Ride', thresholds)
    expect(steps[0].distance).toBeUndefined()
    expect(steps[0].durationSeconds).toBeGreaterThan(0)
  })
})

import { describe, expect, it } from 'vitest'
import {
  cleanDraftSteps,
  createDraftStep,
  moveTargetTop,
  rescaleSteps
} from '../../../../app/utils/workout-step-draft'
import { flattenWorkoutSteps } from '../../../../app/utils/workout-analytics'
import { scaleStructureToDuration } from '../../../../server/utils/planned-workout-structure-sync'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'

const newStep = (metric: 'power' | 'hr' | 'pace', thresholdPace?: number) =>
  createDraftStep({ uid: 'a', name: 'New', metric, durationSeconds: 60, share: 0.7, thresholdPace })

describe('rescaleSteps', () => {
  it('returns to the exact durations, whatever scales came between', () => {
    const steps = [{ durationSeconds: 45, steps: [{ duration: 7, distance: 333 }] }]
    let scaled = rescaleSteps(steps, 1, 0.55)
    scaled = rescaleSteps(scaled, 0.55, 1.35)

    expect(cleanDraftSteps(rescaleSteps(scaled, 1.35, 1))).toEqual(steps)
  })

  it('takes an edited duration as the new base and keeps every other edit', () => {
    const [scaled] = rescaleSteps([{ name: 'A', durationSeconds: 100, duration: 100 }], 1, 1.5)
    const edited = { ...scaled, name: 'B', durationSeconds: 300, duration: 300 }

    expect(cleanDraftSteps(rescaleSteps([edited, newStep('power')], 1.5, 2))).toMatchObject([
      { name: 'B', durationSeconds: 400, duration: 400 },
      { name: 'New', durationSeconds: 80, duration: 80 }
    ])
  })
})

it('scales the rests and send-offs of a swim as well, as the server does', () => {
  const set = { reps: 10, distance: 100, durationSeconds: 100, sendoffSeconds: 120 }
  const steps = [set, { reps: 4, distance: 100, durationSeconds: 100, restSeconds: 20 }]
  const half = cleanDraftSteps(rescaleSteps(steps, 1, 0.5))

  expect(half[0]).toEqual({ reps: 10, distance: 50, durationSeconds: 50, sendoffSeconds: 60 })
  expect(half[1]).toMatchObject({ distance: 50, restSeconds: 10 })
  expect(half).toEqual(scaleStructureToDuration({ steps }, null, 840)!.steps)
})

describe('createDraftStep', () => {
  it.each([
    ['power', undefined, { power: { value: 0.7, units: '%' }, primaryTarget: 'power' }],
    ['hr', undefined, { heartRate: { value: 0.7, units: 'LTHR' }, primaryTarget: 'heartRate' }],
    ['pace', 4, { pace: { range: { start: 2.8, end: 2.8 }, units: 'm/s' }, primaryTarget: 'pace' }]
  ] as const)('gives a %s step a target the server knows', (metric, thresholdPace, expected) => {
    const [saved] = cleanDraftSteps([newStep(metric, thresholdPace)])

    expect(saved).toMatchObject(expected)
    expect(saved).not.toHaveProperty('hr')
    expect(Object.keys(saved!).some((key) => key.startsWith('_'))).toBe(false)
  })

  it('exports a new heart rate step with its intensity', () => {
    const steps = cleanDraftSteps([newStep('hr')])
    expect(WorkoutConverter.toIntervalsICU({ title: 't', type: 'Ride', steps } as any)).toContain(
      '70% LTHR'
    )
  })
})

describe('moveTargetTop', () => {
  it('moves a value, and a range with its width', () => {
    const value = { value: 0.8, units: '%' }
    const range = { range: { start: 200, end: 220 }, units: 'w' }
    moveTargetTop(value, 0.9)
    moveTargetTop(range, 250)

    expect(value.value).toBe(0.9)
    expect(range.range).toEqual({ start: 230, end: 250 })
  })

  it('moves every form of a saved pace', () => {
    const pace = {
      metric: 'pace',
      kind: 'relative',
      relativeToThreshold: { min: 0.75, max: 0.75 },
      rangeMps: { min: 3, max: 3 },
      range: { start: 3, end: 3 },
      units: 'm/s'
    }
    moveTargetTop(pace, 4)

    expect(pace).toMatchObject({
      relativeToThreshold: { min: 1, max: 1 },
      rangeMps: { min: 4, max: 4 },
      range: { start: 4, end: 4 }
    })
  })
})

describe('flattenWorkoutSteps', () => {
  it('repeats single steps as well as groups', () => {
    const step = { reps: 5, durationSeconds: 60 }
    expect(flattenWorkoutSteps([step])).toHaveLength(5)
    expect(flattenWorkoutSteps([{ reps: 2, steps: [step, { durationSeconds: 30 }] }])).toHaveLength(
      12
    )
  })
})

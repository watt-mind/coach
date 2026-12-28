import { describe, expect, it } from 'vitest'

import { computeStructuredWorkoutHash } from '../../../server/utils/planned-workout-structure-sync'
import {
  prescribedStepLength,
  targetDistanceStepSeconds
} from '../../../shared/planned-step-distance'

describe('prescribed length of a step with a time and a distance', () => {
  it.each([
    ['400m', 'Active', 400, 120, 'distance'],
    ['Tempo 1 km', 'Active', 1000, 300, 'distance'],
    ['1 mile', 'Active', 1609, 480, 'distance'],
    ['400m jog', 'Rest', 400, 180, 'distance'],
    ['10 min', 'Active', 2000, 600, 'time'],
    ['90 sec fast', 'Active', 400, 90, 'time'],
    ['10 min at 5k pace', 'Active', 5000, 600, 'time'],
    ['Easy', 'Warmup', 1000, 390, 'time'],
    ['Jog', 'Rest', 200, 90, 'time'],
    ['Steady', 'Active', 2000, 600, 'time'],
    ['Fast', 'Active', 400, 120, 'distance'],
    ['Fast', 'Active', 413, 120, 'time']
  ])('%s (%s), %d m in %d s: by %s', (name, type, distance, durationSeconds, expected) => {
    const step = { name, type, distance, durationSeconds }
    expect(prescribedStepLength(step, 'Run').type).toBe(expected)
    expect(prescribedStepLength(step, 'Swim').type).toBe('distance')
  })

  it('follows the field that says it, as long as that length exists', () => {
    const step = { distance: 2000, durationSeconds: 600, prescribedBy: 'distance' }
    expect(prescribedStepLength(step, 'Run')).toEqual({ type: 'distance', value: 2000 })
    expect(prescribedStepLength({ ...step, distance: undefined }, 'Run').type).toBe('time')
  })

  it('does not make a structure look changed', () => {
    const step = { distance: 2000, durationSeconds: 600 }
    expect(computeStructuredWorkoutHash({ steps: [{ ...step, prescribedBy: 'distance' }] })).toBe(
      computeStructuredWorkoutHash({ steps: [step] })
    )
  })
})

it.each(['mph', 'mi/h', 'miles per hour'])('times a mile at 6 %s', (units) => {
  const step = { distance: 1609.344, pace: { value: 6, units } }
  expect(targetDistanceStepSeconds(step, { workoutType: 'Run', refs: { thresholdPace: 4 } })).toBe(
    600
  )
})

it.each(['1:30,5/100yd', '1:30.5/100 yards'])('times a 200 yard swim at %s', (targetSplit) => {
  expect(
    targetDistanceStepSeconds(
      { distance: 182.88, targetSplit },
      { workoutType: 'Swim', refs: { thresholdPace: 1 } }
    )
  ).toBe(181)
})

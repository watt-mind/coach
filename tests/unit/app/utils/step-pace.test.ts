import { describe, expect, it } from 'vitest'
import {
  enteredPaceText,
  enteredTargetText,
  stepPaceTime,
  stepPaceUnit
} from '../../../../app/utils/step-pace'
import { getStepMetric } from '../../../../app/utils/step-target-units'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import { adaptStructuredWorkout } from '../../../../shared/structured-workout-contract'

const context = (workoutType: string, distanceUnits = 'Kilometers') => ({
  workoutType,
  distanceUnits,
  paceLabel: 'Pace'
})

/** The pace target as it is saved for a line of the text editor. */
function savedStep(line: string, workoutType: string) {
  const steps = WorkoutParser.parseIntervalsICU(line, { workoutType })
  return adaptStructuredWorkout(
    { steps },
    {
      source: 'MANUAL_EDIT',
      zoneProfileSnapshot: { version: 1, pace: { thresholdMps: 1.1, ranges: [] } } as any
    }
  )!.steps![0] as any
}

describe('the pace of a step', () => {
  it('follows the sport and the unit of the athlete', () => {
    expect(stepPaceUnit(context('Run')).label).toBe('/km')
    expect(stepPaceUnit(context('Run', 'Miles')).label).toBe('/mi')
    expect(stepPaceUnit(context('Swim', 'Miles')).label).toBe('/100 m')
    expect(stepPaceTime(1000 / 270, context('Run'))).toBe('4:30')
    expect(stepPaceTime(1000 / 270, context('Run', 'Miles'))).toBe('7:15')
  })

  it('carries rounded seconds over to the next minute', () => {
    expect(stepPaceTime(1000 / 239.7, context('Run'))).toBe('4:00')
  })

  it('shows what was entered', () => {
    expect(
      enteredPaceText(savedStep('- 100mtr 1:32/100m Pace', 'Swim').pace, context('Swim'))
    ).toBe('1:32/100 m')
    expect(enteredPaceText(savedStep('- 10m 4:30/km Pace', 'Run').pace, context('Run'))).toBe(
      '4:30/km'
    )
    expect(enteredPaceText(savedStep('- 400mtr 90% Pace', 'Swim').pace, context('Swim'))).toBe(
      '90% Pace'
    )
    expect(
      enteredPaceText(
        { range: { start: 1000 / 280, end: 1000 / 260 }, units: 'm/s' },
        context('Run')
      )
    ).toBe('4:20-4:40/km')
    expect(enteredPaceText({ value: 2, units: 'pace_zone' }, context('Run'))).toBeNull()
  })

  it('names any other target of a swim step', () => {
    const swim = context('Swim')
    expect(enteredTargetText({ heartRate: { value: 0.85, units: 'LTHR' } }, swim)).toBe('85% LTHR')
    expect(enteredTargetText({ pace: { value: 2, units: 'pace_zone' } }, swim)).toBe('Z2 Pace')
    expect(enteredTargetText({ distance: 100 }, swim)).toBeNull()
  })

  it('reads the target that a step has when it has none of the wanted kind', () => {
    expect(getStepMetric({ power: { value: 0.8 } }, 'pace')).toBe('power')
    expect(getStepMetric({ power: { value: 0.8 }, pace: { value: 0.8 } }, 'pace')).toBe('pace')
    expect(getStepMetric({}, 'pace')).toBe('pace')
  })
})

it('shows a captured swim speed range even without a duplicate raw range', () => {
  const pace = { units: 'm/s', kind: 'absolute', rangeMps: { min: 1, max: 1.25 } }
  expect(enteredTargetText({ pace }, context('Swim'))).toBe('1:20-1:40/100 m')
})

it.each(['Rowing', 'Indoor Rowing', 'VirtualRow'])('shows %s targets per 500 m', (type) => {
  const step = savedStep('- 10m 2:00/500m', type)
  expect(enteredTargetText(step, context(type, 'Miles'))).toBe('2:00/500 m')
})

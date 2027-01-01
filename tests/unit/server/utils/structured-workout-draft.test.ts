import { describe, expect, it } from 'vitest'

import {
  compileWorkoutPlanDraftToStructure,
  isDraftStructuredWorkoutSupported
} from '../../../../server/utils/structured-workout-draft'

describe('structured workout draft compiler', () => {
  it('compiles single-target draft steps into structured workout steps', () => {
    const compiled = compileWorkoutPlanDraftToStructure({
      description: 'Threshold builder.',
      coachInstructions: 'Stay controlled early.',
      steps: [
        {
          type: 'Warmup',
          name: 'Ease in',
          intent: 'warmup',
          durationSeconds: 600,
          target: { metric: 'power', value: 0.6, units: '%' }
        },
        {
          type: 'Active',
          name: 'Threshold',
          intent: 'threshold',
          durationSeconds: 480,
          target: {
            metric: 'power',
            range: { start: 0.95, end: 1.0 },
            units: '%'
          }
        }
      ]
    })

    expect(compiled).toMatchObject({
      description: 'Threshold builder.',
      coachInstructions: 'Stay controlled early.',
      steps: [
        {
          type: 'Warmup',
          name: 'Ease in',
          intent: 'warmup',
          durationSeconds: 600,
          primaryTarget: 'power',
          power: { value: 0.6, units: '%' }
        },
        {
          type: 'Active',
          name: 'Threshold',
          intent: 'threshold',
          durationSeconds: 480,
          primaryTarget: 'power',
          power: { range: { start: 0.95, end: 1.0 }, units: '%' }
        }
      ]
    })
  })

  it('compiles repeated child steps and rpe targets', () => {
    const compiled = compileWorkoutPlanDraftToStructure({
      coachInstructions: 'Relax on recoveries.',
      steps: [
        {
          type: 'Active',
          name: 'Main set',
          reps: 4,
          steps: [
            {
              type: 'Active',
              name: 'On',
              durationSeconds: 60,
              target: { metric: 'rpe', value: 8 }
            },
            {
              type: 'Rest',
              name: 'Off',
              durationSeconds: 60,
              target: { metric: 'heartRate', value: 0.65, units: 'LTHR' }
            }
          ]
        }
      ]
    })

    expect(compiled.steps[0]).toMatchObject({
      reps: 4,
      steps: [
        {
          name: 'On',
          primaryTarget: 'rpe',
          rpe: 8
        },
        {
          name: 'Off',
          primaryTarget: 'heartRate',
          heartRate: { value: 0.65, units: 'LTHR' }
        }
      ]
    })
  })

  it('supports only ride and run types for draft generation', () => {
    expect(isDraftStructuredWorkoutSupported('Ride')).toBe(true)
    expect(isDraftStructuredWorkoutSupported('VirtualRide')).toBe(true)
    expect(isDraftStructuredWorkoutSupported('Run')).toBe(true)
    expect(isDraftStructuredWorkoutSupported('Swim')).toBe(true)
    expect(isDraftStructuredWorkoutSupported('WeightTraining')).toBe(false)
  })

  it('truncates runaway targetSplit text when compiling drafts', () => {
    const compiled = compileWorkoutPlanDraftToStructure({
      coachInstructions: 'Stay easy.',
      steps: [
        {
          type: 'Active',
          name: 'Endurance',
          durationSeconds: 1800,
          targetSplit: 'x'.repeat(600),
          target: { metric: 'pace', range: { start: 0.7, end: 0.8 }, units: 'Pace' }
        }
      ]
    })

    expect(compiled.steps[0].targetSplit.endsWith('...')).toBe(true)
    expect(compiled.steps[0].targetSplit.length).toBeLessThanOrEqual(500)
  })

  it('compiles swim-specific draft fields', () => {
    const compiled = compileWorkoutPlanDraftToStructure({
      coachInstructions: 'Hold form through the set.',
      steps: [
        {
          type: 'Active',
          name: 'Main swim set',
          reps: 6,
          steps: [
            {
              type: 'Active',
              name: 'CSS rep',
              distanceMeters: 100,
              stroke: 'Free',
              equipment: ['Pull Buoy'],
              sendoffSeconds: 110,
              targetSplit: '1:40/100m',
              cssPercent: 1.02,
              target: { metric: 'rpe', value: 7 }
            },
            {
              type: 'Rest',
              name: 'Easy float',
              restSeconds: 20
            }
          ]
        }
      ]
    })

    expect(compiled.steps[0]).toMatchObject({
      reps: 6,
      steps: [
        {
          name: 'CSS rep',
          distance: 100,
          stroke: 'Free',
          equipment: ['Pull Buoy'],
          sendoffSeconds: 110,
          targetSplit: '1:40/100m',
          cssPercent: 1.02,
          primaryTarget: 'rpe',
          rpe: 7
        },
        {
          name: 'Easy float',
          restSeconds: 20
        }
      ]
    })
  })

  it('keeps an RPE that is given as a range', () => {
    const target = { metric: 'rpe' as const, range: { start: 7, end: 8 } }
    const { steps } = compileWorkoutPlanDraftToStructure({
      coachInstructions: '',
      steps: [{ type: 'Active', durationSeconds: 300, target }]
    })
    expect(steps[0]).toMatchObject({ primaryTarget: 'rpe', rpe: 7.5 })
  })

  it.each([
    ['the total of a set', 'Swim', { distanceMeters: 400, reps: 8, sendoffSeconds: 90 }, 50],
    ['the total of a short set', 'Swim', { distanceMeters: 200, reps: 4, sendoffSeconds: 90 }, 50],
    ['one rep', 'Swim', { distanceMeters: 100, reps: 8, sendoffSeconds: 120 }, 100],
    ['a rest given as send-off', 'Swim', { distanceMeters: 100, reps: 8, sendoffSeconds: 20 }, 100],
    ['a set without a send-off', 'Swim', { distanceMeters: 400, reps: 8, restSeconds: 20 }, 400],
    ['a single swim', 'Swim', { distanceMeters: 400, sendoffSeconds: 90 }, 400],
    ['a run', 'Run', { distanceMeters: 400, reps: 8, sendoffSeconds: 120 }, 400]
  ])('reads the distance of %s', (_case, type, fields, distance) => {
    const draft = { coachInstructions: '', steps: [{ type: 'Active' as const, ...fields }] }
    expect(compileWorkoutPlanDraftToStructure(draft, type).steps[0]).toMatchObject({ distance })
  })
})

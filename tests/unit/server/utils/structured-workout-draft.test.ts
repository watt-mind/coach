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

  describe('a repeat that carries its work itself', () => {
    const rest = { type: 'Rest' as const, name: 'Jog', durationSeconds: 120 }
    const target = { metric: 'pace' as const, value: 1.05, units: 'Pace' as const }
    const compile = (step: Record<string, unknown>, sport = 'Run') =>
      compileWorkoutPlanDraftToStructure(
        { coachInstructions: '', steps: [{ type: 'Active', name: 'Reps', ...step }] },
        sport
      ).steps[0]

    it.each([
      ['time', { durationSeconds: 240 }, { durationSeconds: 240 }],
      ['distance', { distanceMeters: 1000 }, { distance: 1000 }]
    ])('gets the work by %s as its first step', (_case, length, compiled) => {
      const step = compile({ ...length, reps: 8, intent: 'vo2', target, steps: [rest] })
      expect(step).toEqual({
        type: 'Active',
        name: 'Reps',
        reps: 8,
        steps: [
          {
            type: 'Active',
            name: 'Reps',
            intent: 'vo2',
            ...compiled,
            primaryTarget: 'pace',
            pace: { value: 1.05, units: 'Pace' }
          },
          { type: 'Rest', name: 'Jog', durationSeconds: 120 }
        ]
      })
    })

    it('stays as it is when the work is already inside', () => {
      const work = { type: 'Active', name: 'Fast', durationSeconds: 240 }
      const { steps, reps } = compile({ durationSeconds: 2880, reps: 8, steps: [work, rest] })
      expect(reps).toBe(8)
      expect(steps.map((child: any) => child.name)).toEqual(['Fast', 'Jog'])
    })

    it('stays as it is when easy parts alternate and the repeat names their total', () => {
      const walk = { type: 'Rest', name: 'Walk', durationSeconds: 180 }
      const { steps } = compile({ durationSeconds: 1800, reps: 6, steps: [rest, walk] })
      expect(steps.map((child: any) => child.name)).toEqual(['Jog', 'Walk'])
    })

    it('reads the distance of a swim set that is given as its total', () => {
      const wall = { type: 'Rest', name: 'Wall', durationSeconds: 15 }
      const set = { distanceMeters: 400, reps: 8, sendoffSeconds: 60, steps: [wall] }
      expect(compile(set, 'Swim').steps[0]).toMatchObject({ distance: 50, sendoffSeconds: 60 })
    })

    it('stays as it is without a length', () => {
      expect(compile({ reps: 8, steps: [rest] }).steps).toHaveLength(1)
    })
  })
})

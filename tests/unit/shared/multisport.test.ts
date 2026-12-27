import { describe, expect, it } from 'vitest'
import { isPlanLeg, planOfLeg } from '../../../shared/multisport'

const step = (name: string | undefined, durationSeconds: number) => ({ name, durationSeconds })
const race = (steps: object[] | null) => ({
  id: 'plan',
  type: 'Triathlon',
  title: 'Race',
  category: 'RACE_A',
  durationSec: 10800,
  tss: 180,
  structuredWorkout: steps && { steps }
})
const at = (id: string, type: string, hour: number) => ({
  id,
  type,
  date: new Date(Date.UTC(2026, 5, 1, hour))
})
const swim = at('s', 'Swim', 7)
const ride = at('b', 'VirtualRide', 8)
const run = at('r', 'Run', 10)

describe('the plan of one leg', () => {
  it.each([
    [{ type: 'Triathlon', title: 'Race' }, 'Swim', true],
    [{ type: 'Workout', title: 'Brick: bike and run' }, 'Run', true],
    [{ type: 'Triathlon', title: 'Race' }, 'Triathlon', false],
    [{ type: 'Aquabike', title: 'Race' }, 'Aquabike', false],
    [{ type: 'Swimrun', title: 'Race' }, 'Swimrun', false],
    [{ type: 'Ride', title: 'Brick ride' }, 'Ride', false],
    [{ type: 'Ride', title: 'Endurance' }, 'Ride', false]
  ])('tells a leg of %o recorded as %s: %s', (plan, type, expected) => {
    expect(isPlanLeg(plan, type)).toBe(expected)
  })

  it('has no targets when the plan names none for it', () => {
    for (const steps of [null, [step('Main set', 10800)], [step('Swim', 1200)]]) {
      const { plan, isComparable } = planOfLeg(race(steps), swim, [swim, ride, run])
      expect(isComparable).toBe(false)
      expect(plan).toMatchObject({
        category: 'RACE_A',
        durationSec: null,
        tss: null,
        structuredWorkout: null
      })
    }
  })

  it('is the part that the plan names', () => {
    const steps = [
      step('Swim', 1200),
      step('T1', 120),
      { name: 'Bike', reps: 2, steps: [step('Hard', 1800), step('Stride out', 600)] },
      step(undefined, 300),
      step('Transition', 60),
      step('Run', 2400)
    ]
    const part = (workout: typeof swim) => planOfLeg(race(steps), workout, [swim, ride, run])
    expect(part(swim)).toMatchObject({ isComparable: true, plan: { durationSec: 1200 } })
    expect(part(ride).plan).toMatchObject({
      type: 'Ride',
      tss: null,
      durationSec: 5100,
      structuredWorkout: { steps: [steps[2], steps[3]] }
    })
    expect(part(run).plan.structuredWorkout!.steps).toEqual([steps[5]])
  })

  it('tells the two runs of a duathlon apart, once both are there', () => {
    const plan = race([step('Run 1', 600), step('Bike', 3600), step('Run 2', 1200)])
    const first = at('r1', 'Run', 7)
    expect(planOfLeg(plan, run, [run, ride, first]).plan.durationSec).toBe(1200)
    expect(planOfLeg(plan, first, [run, ride, first]).plan.durationSec).toBe(600)
    expect(planOfLeg(plan, first, [first, ride]).isComparable).toBe(false)
  })
})

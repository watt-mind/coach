import { describe, expect, it } from 'vitest'

import { repairMissingRecovery } from '../../../server/utils/structured-workout-recovery'
import { hasValidRepeatBlockRecovery } from '../../../server/utils/structured-workout-validation'

const warmup = { type: 'Warmup', durationSeconds: 600, power: { value: 0.5, units: '%' } }
const cooldown = {
  type: 'Cooldown',
  durationSeconds: 600,
  power: { range: { start: 0.55, end: 0.4 }, ramp: true, units: '%' }
}
const effort = (seconds = 480) => ({
  type: 'Active',
  name: 'Threshold',
  durationSeconds: seconds,
  power: { value: 0.95, units: '%' }
})
const total = (steps: any[]): number =>
  steps.reduce(
    (sum, step) => sum + (step.steps ? total(step.steps) : step.durationSeconds) * (step.reps || 1),
    0
  )

describe('repairMissingRecovery', () => {
  it.each([
    ['a repeat block of efforts only', () => [{ reps: 3, steps: [effort()] }]],
    ['a repeated step without sub-steps', () => [{ ...effort(), reps: 3 }]],
    ['efforts written out one after another', () => [effort(), effort(), effort()]],
    ['a nested repeat block', () => [{ type: 'Active', steps: [{ reps: 3, steps: [effort()] }] }]]
  ])('adds easy recovery to %s', (_name, main) => {
    const steps: any[] = [{ ...warmup }, ...main(), { ...cooldown }]
    expect(hasValidRepeatBlockRecovery(steps).valid).toBe(false)

    const added = repairMissingRecovery(steps, { plannedDurationSec: total(steps) })

    expect(added).toBeGreaterThan(0)
    expect(hasValidRepeatBlockRecovery(steps)).toEqual({ valid: true, reason: null })
    // The easy parts made room, so the planned duration still holds.
    expect(total(steps)).toBe(2640)
    expect(JSON.stringify(steps)).toContain('"value":0.4')
  })

  it('keeps warmup and cooldown at three minutes or more', () => {
    const steps: any[] = [
      { ...warmup, durationSeconds: 200 },
      { reps: 6, steps: [effort()] },
      { ...cooldown, durationSeconds: 200 }
    ]

    repairMissingRecovery(steps, { plannedDurationSec: total(steps) })

    expect(steps[0].durationSeconds).toBe(180)
    expect(steps[2].durationSeconds).toBe(180)
  })

  it('rests at the wall in a swim', () => {
    const steps: any[] = [{ reps: 4, steps: [{ type: 'Active', distance: 100 }] }]

    repairMissingRecovery(steps, { plannedDurationSec: 0, workoutType: 'Swim' })

    expect(steps[0].steps).toEqual([{ type: 'Active', distance: 100, restSeconds: 20 }])
  })

  it('changes nothing when recovery is there', () => {
    const steps: any[] = [
      { ...warmup },
      { reps: 3, steps: [effort(), { type: 'Rest', durationSeconds: 120 }] },
      { ...cooldown }
    ]
    const before = structuredClone(steps)

    expect(repairMissingRecovery(steps, { plannedDurationSec: 100 })).toBe(0)
    expect(steps).toEqual(before)
  })
})

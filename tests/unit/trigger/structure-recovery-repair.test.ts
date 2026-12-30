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

  it('leaves over-unders without a pause, but not a block that changes only length or cadence', () => {
    const over = { ...effort(60), power: { value: 1.05, units: '%' } }
    const under = { ...effort(120), power: { value: 0.9, units: '%' } }
    const steps: any[] = [{ ...warmup }, { reps: 4, steps: [over, under] }, { ...cooldown }]
    const before = structuredClone(steps)

    expect(hasValidRepeatBlockRecovery(steps)).toEqual({ valid: true, reason: null })
    expect(repairMissingRecovery(steps, { plannedDurationSec: 1920 })).toBe(0)
    expect(steps).toEqual(before)

    for (const other of [
      { ...over, durationSeconds: 120 },
      { ...over, cadence: 60 }
    ]) {
      expect(hasValidRepeatBlockRecovery([{ reps: 4, steps: [over, other] }]).valid).toBe(false)
    }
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

  it.each([
    ['pace', { pace: { value: 3, units: 'm/s' } }, { pace: { value: 3.5, units: 'm/s' } }],
    ['heart rate', { heartRate: { value: 0.7 } }, { heartRate: { value: 0.8 } }],
    ['RPE', { rpe: 5 }, { rpe: 7 }]
  ])('keeps a progression by %s continuous', (_name, first, second) => {
    const run = (target: object) => ({ type: 'Active', durationSeconds: 600, ...target })
    const steps: any[] = [{ ...warmup }, run(first), run(second), { ...cooldown }]
    const before = structuredClone(steps)

    expect(hasValidRepeatBlockRecovery(steps)).toEqual({ valid: true, reason: null })
    expect(repairMissingRecovery(steps, { plannedDurationSec: 2400, workoutType: 'Run' })).toBe(0)
    expect(steps).toEqual(before)
    expect(hasValidRepeatBlockRecovery([run(first), run(first)]).valid).toBe(false)
  })

  it.each([
    ['send-off', { sendoffSeconds: 120 }],
    ['send-off and split', { sendoffSeconds: 120, targetSplit: '1:40/100m' }],
    ['wall rest', { restSeconds: 20 }]
  ])('accepts a swim set with a %s, written as a set or out in full', (_name, rest) => {
    const swim = { type: 'Active', distance: 100, ...rest }
    const { sendoffSeconds: _sendoff, ...inner } = swim as any
    for (const steps of [
      [{ ...swim, reps: 10 }],
      [{ reps: 10, steps: [swim] }],
      [swim, swim, swim],
      ...('sendoffSeconds' in rest ? [[{ reps: 10, ...rest, steps: [inner] }]] : [])
    ]) {
      expect(hasValidRepeatBlockRecovery(steps)).toEqual({ valid: true, reason: null })
      const before = structuredClone(steps)
      repairMissingRecovery(steps, { plannedDurationSec: 0, workoutType: 'Swim' })
      expect(steps).toEqual(before)
    }
  })

  it('refuses a send-off that leaves no time to rest', () => {
    const swim = { type: 'Active', distance: 100, reps: 10, targetSplit: '2:00/100m' }
    expect(hasValidRepeatBlockRecovery([{ ...swim, sendoffSeconds: 110 }]).valid).toBe(false)
  })
})

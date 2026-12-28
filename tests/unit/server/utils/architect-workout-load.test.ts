import { describe, expect, it } from 'vitest'

import { architectWorkoutWrite } from '../../../../server/utils/plans/architect-workout'

describe('the rating of a load in the plan editor', () => {
  const structuredWorkout = {
    steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }]
  }
  const stored = {
    type: 'Ride',
    durationSec: 3600,
    tss: 137,
    structuredWorkout: { ...structuredWorkout, loadRating: { tss: 64, refs: { ftp: 250 } } }
  }
  const save = (tss: number | null) =>
    architectWorkoutWrite(
      { type: 'Ride', durationSec: 3600, tss, structuredWorkout } as any,
      stored,
      [],
      true
    ).fields as any

  it('comes with a load that is calculated again', () => {
    const fields = save(null)
    expect(fields.tss).toBeGreaterThan(0)
    expect(fields.structuredWorkout.loadRating.tss).toBe(fields.tss)
  })

  it('stays beside an entered load', () => {
    const fields = save(90)
    expect(fields.tss).toBe(90)
    expect(fields).not.toHaveProperty('structuredWorkout')
  })
})

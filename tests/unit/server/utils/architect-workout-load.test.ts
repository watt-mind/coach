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
  const saveSession = (sent: object, before: object | null = stored) =>
    architectWorkoutWrite(
      { type: 'Ride', durationSec: 3600, tss: null, structuredWorkout, ...sent } as any,
      before,
      [],
      true
    ).fields as any
  const save = (tss: number | null) => saveSession({ tss })
  const steps = (durationSeconds: number) => ({
    steps: [{ ...structuredWorkout.steps[0], durationSeconds }]
  })

  it('comes with a load that is calculated again', () => {
    const fields = save(null)
    expect(fields.tss).toBeGreaterThan(0)
    expect(fields.structuredWorkout.loadRating.tss).toBe(fields.tss)
  })

  it('gives way to the mark of a newly entered load (CW-1552)', () => {
    const fields = save(90)
    expect(fields.tss).toBe(90)
    expect(fields.structuredWorkout).toMatchObject({ ...structuredWorkout, isLoadHandSet: true })
  })

  it('stays beside a load that the editor only sends back (CW-1552)', () => {
    const fields = save(137)
    expect(fields.tss).toBe(137)
    expect(fields).not.toHaveProperty('structuredWorkout')
  })

  it.each([
    ['sent back with other steps', { tss: 137, structuredWorkout: steps(3000) }],
    [
      'changed along with the duration',
      { tss: 206, durationSec: 5400, structuredWorkout: steps(5400) }
    ],
    ['as calculated before', { tss: 64, structuredWorkout: stored.structuredWorkout }]
  ])('marks no load %s (CW-1552)', (_name, sent) => {
    const fields = saveSession(sent)
    expect(fields.tss).toBe(sent.tss)
    expect(fields.structuredWorkout?.isLoadHandSet).toBeUndefined()
  })

  it('marks a load entered together with other steps, and one that a copy brings (CW-1552)', () => {
    const entered = saveSession({ tss: 90, durationSec: 5400, structuredWorkout: steps(5400) })
    expect(entered.structuredWorkout.isLoadHandSet).toBe(true)

    const copy = (structure: object) =>
      saveSession({ tss: 90, structuredWorkout: structure }, null).structuredWorkout.isLoadHandSet
    expect(copy({ ...structuredWorkout, isLoadHandSet: true })).toBe(true)
    expect(copy(structuredWorkout)).toBeUndefined()
  })
})

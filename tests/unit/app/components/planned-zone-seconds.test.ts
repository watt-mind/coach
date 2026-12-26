import { expect, it } from 'vitest'
import {
  plannedPowerZone,
  plannedZoneSeconds
} from '../../../../app/components/activities/plannedZoneSeconds'
it('counts repeated blocks and repeated steps, excluding skipped plans', () => {
  const structuredWorkout = {
    steps: [
      {
        reps: 3,
        steps: [
          { repeat: 2, durationSeconds: 30, power: { value: 1 } },
          { duration: 60, power: { range: { start: 0.4, end: 0.6 } } }
        ]
      }
    ]
  }
  expect(
    plannedZoneSeconds(
      [{ structuredWorkout }, { status: 'skipped', structuredWorkout }],
      200,
      (w) => (w >= 180 ? 1 : 0)
    )
  ).toEqual([180, 180, 0, 0, 0, 0, 0, 0])
})

it('counts fractional FTP targets and clamps planned power at both limits', () => {
  const zones = [
    { min: 138, max: 187 },
    { min: 188, max: 225 }
  ]
  const steps = [0.4, 0.749, 0.75, 1.1].map((value, index) => ({
    durationSeconds: 10 * (index + 1),
    power: { value }
  }))
  const totals = plannedZoneSeconds([{ structuredWorkout: { steps } }], 250, (watts) =>
    plannedPowerZone(watts, zones)
  )
  expect(totals).toEqual([30, 70, 0, 0, 0, 0, 0, 0])
  expect(plannedPowerZone(187.5, [])).toBe(-1)
})

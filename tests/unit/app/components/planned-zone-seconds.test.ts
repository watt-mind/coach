import { expect, it } from 'vitest'
import { plannedZoneSeconds } from '../../../../app/components/activities/plannedZoneSeconds'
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

import { expect, it } from 'vitest'
import { predictRace, raceTarget, thresholdEffort } from '../../../shared/race-plan'
it('uses the slower marathon time without a recent qualifying run', () => {
  const p = predictRace({
    distanceM: 42195,
    threshold: thresholdEffort(3),
    longestRunM: 0,
    efforts: [],
    now: new Date()
  })!
  expect(raceTarget(p, 0, 42195).target?.seconds).toBe(p.slowSec)
})

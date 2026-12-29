import { expect, it } from 'vitest'
import { buildWorkoutAnalysisFactsV2 } from '../../../../server/utils/workout-analysis-facts'

/** A shorter one can pass by chance: how many arguments a call takes depends on the stack. */
const WEEK_SEC = 7 * 86_400

it('recognizes ERG mode in a trainer recording of a week', () => {
  const time = Array.from({ length: WEEK_SEC }, (_, i) => i)
  const facts: any = buildWorkoutAnalysisFactsV2({
    workout: {
      id: 'w',
      type: 'VirtualRide',
      trainer: true,
      durationSec: time.length,
      streams: {
        time,
        watts: time.map(() => 200),
        targetPower: time.map(() => 200),
        cadence: time.map((i) => 80 + (i % 20))
      }
    }
  } as any)
  expect(JSON.stringify(facts)).toContain('Cadence varied while power remained pinned to target.')
}, 60_000)

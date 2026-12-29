import { describe, expect, it } from 'vitest'

import {
  analyzePacingStrategy,
  lapSplitsForAthlete,
  providerLapSplits,
  calculateSplitPaceVariability
} from '../../../../server/utils/pacing'

describe('pacing from splits alone', () => {
  it('measures the variability in meters per second, as for a recording', () => {
    const splits = [{ paceSeconds: 300 }, { paceSeconds: 360 }]
    expect(calculateSplitPaceVariability(splits)).toBeCloseTo((1000 / 300 - 1000 / 360) / 2)
    expect(calculateSplitPaceVariability(splits.slice(1))).toBeNull()
  })

  it('gives no grade for a single split', () => {
    const result = analyzePacingStrategy([{ distance: 1000, paceSeconds: 300 }])
    expect(result.strategy).toBe('insufficient_data')
    expect(result).not.toHaveProperty('evenness')
  })
})

it('keeps rowing splits per 500 m alongside the stored seconds per kilometre', () => {
  const streams = {
    time: [0, 240, 480],
    distance: [0, 1000, 2000],
    lapSplits: [{ paceSeconds: 240 }, { paceSeconds: 240 }]
  }
  expect(lapSplitsForAthlete(streams, 'Miles', 'Indoor Rowing')).toEqual([
    { paceSeconds: 240, pace: '2:00/500m' },
    { paceSeconds: 240, pace: '2:00/500m' }
  ])
  const raw = { splits_metric: [{ distance: 500, moving_time: 110 }] }
  expect(providerLapSplits(raw, 'Kilometers', 'Rowing')?.[0]).toMatchObject({
    paceSeconds: 220,
    pace: '1:50/500m'
  })
})

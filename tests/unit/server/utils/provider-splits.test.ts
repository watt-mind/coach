import { expect, it } from 'vitest'
import { pickProviderSplits, providerLapSplits } from '../../../../server/utils/pacing'
it('uses the populated splits when the preferred set is empty', () => {
  const splits = [{ distance: 1000, moving_time: 300 }]
  expect(pickProviderSplits({ splits_standard: [], splits_metric: splits }, 'Miles')).toEqual(
    splits
  )
  expect(pickProviderSplits({ splits_standard: splits, splits_metric: [] }, 'Kilometers')).toEqual(
    splits
  )
})

it('cuts a swim in kilometres for an athlete who uses miles too (CW-1505)', () => {
  const raw = {
    splits_metric: [{ distance: 1000, moving_time: 1200 }],
    splits_standard: [{ distance: 1609.3, moving_time: 1900 }]
  }
  expect(providerLapSplits(raw, 'Miles', 'Swim')![0]!.distance).toBe(1000)
  expect(providerLapSplits(raw, 'Miles', 'Run')![0]!.distance).toBe(1609.3)
})

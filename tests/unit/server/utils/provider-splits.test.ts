import { expect, it } from 'vitest'
import { pickProviderSplits } from '../../../../server/utils/pacing'
it('uses the populated splits when the preferred set is empty', () => {
  const splits = [{ distance: 1000, moving_time: 300 }]
  expect(pickProviderSplits({ splits_standard: [], splits_metric: splits }, 'Miles')).toEqual(
    splits
  )
  expect(pickProviderSplits({ splits_standard: splits, splits_metric: [] }, 'Kilometers')).toEqual(
    splits
  )
})

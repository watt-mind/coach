import { describe, expect, it } from 'vitest'
import { getLapMetricValues } from '../../../../server/utils/analytics/lap-metrics'

describe('lap averages from streams', () => {
  it('weighs each reading by the time it stands for', () => {
    const dense = Array.from({ length: 60 }, (_, i) => i + 1)
    const sparse = [70, 80, 90, 100, 110, 120]

    const values = getLapMetricValues(
      {
        lapSplits: [{ time: 120 }],
        time: [...dense, ...sparse],
        watts: [...dense.map(() => 100), ...sparse.map(() => 300)]
      },
      'avgPower'
    )

    expect(values).toEqual([200])
  })
})

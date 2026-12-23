import { describe, expect, it, vi } from 'vitest'
import { analyticsRepository } from '../../../../../server/utils/repositories/analyticsRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findMany: vi.fn(async () => []) } }
}))

const day = (n: number) => new Date(`2026-03-0${n}T00:00:00Z`)
const options = (...aggregations: string[]) =>
  ({
    source: 'wellness',
    metrics: aggregations.map((aggregation) => ({ field: 'hrv', aggregation }))
  }) as any
const data = (results: any[], ...aggregations: string[]) =>
  analyticsRepository
    .formatChartData(results, options(...aggregations))
    .datasets.map((dataset) => dataset.data)

describe('analytics series with missing values', () => {
  it.each(['avg', 'min', 'max'])('keeps a missing %s as a gap and a zero as zero', (agg) => {
    const rows = [55, null, 60, 0].map((value, i) => ({ bucket: day(i + 1), metric_0: value }))

    expect(data(rows, agg)).toEqual([[55, null, 60, 0]])
  })

  it('keeps an all-null series empty', () => {
    const rows = [1, 2].map((n) => ({ bucket: day(n), metric_0: null }))

    expect(data(rows, 'avg')).toEqual([[null, null]])
  })

  it('keeps empty sums and counts at zero', () => {
    const rows = [{ bucket: day(1), metric_0: null, metric_1: 0n }]

    expect(data(rows, 'sum', 'count')).toEqual([[0], [0]])
  })

  it('does not invent measurements for an athlete without a bucket', async () => {
    const query = vi
      .spyOn(analyticsRepository, 'executeAggregatedQuery')
      .mockImplementation(async (_requester, [athlete]) =>
        athlete === 'a'
          ? [{ bucket: day(1), metric_0: 55, metric_1: 55 }]
          : [{ bucket: day(2), metric_0: 0, metric_1: 0 }]
      )

    const result = await analyticsRepository.queryAthleteComparison(
      'coach',
      ['a', 'b'],
      options('avg', 'sum')
    )

    expect(result.datasets.map((dataset) => dataset.data)).toEqual([
      [55, null],
      [55, 0],
      [null, 0],
      [0, 0]
    ])
    query.mockRestore()
  })
})

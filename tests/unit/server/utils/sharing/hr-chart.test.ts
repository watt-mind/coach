import { describe, expect, it } from 'vitest'
import { buildHeartRateChartSvg } from '../../../../../server/utils/sharing/hr-chart'

const size = { width: 700, height: 200, padding: 0 }
const lines = (svg: string) =>
  [...svg.matchAll(/<polyline points="([^"]+)" fill="none" stroke="#EF4444"/g)].map((match) =>
    match[1]!.split(' ').map((point) => Number(point.split(',')[0]))
  )

describe('buildHeartRateChartSvg', () => {
  it('keeps the place of each sample and breaks the line where readings are missing', () => {
    const svg = buildHeartRateChartSvg([100, 110, 0, 0, null, 0, 160, 170], size)!

    expect(lines(svg)).toEqual([
      [0, 100],
      [600, 700]
    ])
  })

  it('thins a long recording without closing its gaps', () => {
    const samples = [...Array(1000).fill(120), ...Array(1000).fill(0), ...Array(1000).fill(150)]
    const [first, second, ...rest] = lines(buildHeartRateChartSvg(samples, size)!)

    expect(rest).toEqual([])
    expect(first!.length + second!.length).toBeLessThanOrEqual(245)
    expect(second![0]! - first!.at(-1)!).toBeGreaterThan(200)
  })
})

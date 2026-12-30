import { chartAlpha, chartColors, chartLineColor } from '~/utils/chart-colors'

/** How long ago the athlete last came near the best of a point on a power or pace curve. */
export type FreshnessState = 'fresh' | 'aging' | 'stale' | 'unknown'

const RANK: Record<string, number> = { fresh: 1, aging: 2, stale: 3 }

export function freshnessColor(state?: string) {
  if (state === 'fresh') return chartColors.blue
  if (state === 'aging') return chartLineColor('amber')
  if (state === 'stale') return chartColors.red
  return chartColors.gray
}

/** The state that a line between points, or the whole curve, is drawn in. */
export const worstFreshness = (states: (string | undefined)[]) =>
  states.reduce((worst, state) =>
    (RANK[state ?? ''] ?? 0) > (RANK[worst ?? ''] ?? 0) ? state : worst
  )

function bandColor(state: string) {
  if (state === 'fresh') return chartAlpha('blue', 0.08)
  if (state === 'aging') return chartAlpha('amber', 0.08)
  if (state === 'stale') return chartAlpha('red', 0.08)
  return chartAlpha('gray', 0.06)
}

/** Colors the area behind each point of the first line by its `freshnessStates`. */
export const freshnessBandsPlugin = (isShown: () => boolean) => ({
  id: 'freshnessBands',
  beforeDatasetsDraw(chart: any) {
    if (!isShown()) return
    const states = chart?.data?.datasets?.[0]?.freshnessStates
    if (!Array.isArray(states) || states.length === 0) return

    const points = chart.getDatasetMeta(0)?.data || []
    const { ctx, chartArea } = chart
    if (!points.length || !chartArea) return

    ctx.save()
    for (let i = 0; i < points.length; i++) {
      if (!points[i]) continue
      const x = points[i].x
      const prevX = points[i - 1]?.x
      const nextX = points[i + 1]?.x
      const left = prevX !== undefined ? (prevX + x) / 2 : chartArea.left
      const right = nextX !== undefined ? (x + nextX) / 2 : chartArea.right

      ctx.fillStyle = bandColor(states[i])
      ctx.fillRect(left, chartArea.top, right - left, chartArea.bottom - chartArea.top)
    }
    ctx.restore()
  }
})

import { chartAlpha, chartColors, type ChartColor } from '~/utils/chart-colors'

const order: ChartColor[] = [
  'blue',
  'green',
  'amber',
  'purple',
  'orange',
  'cyan',
  'pink',
  'red',
  'indigo',
  'gray'
]

/**
 * Colours for series whose names are only known at run time, such as AI models. A name keeps the
 * colour it got first, so the charts of one page agree. After ten names the colours come again, paler. Call it once per page and per kind of name.
 */
export const createSeriesColors = () => {
  const names = new Map<string, number>()

  return (name: string): string => {
    if (!names.has(name)) names.set(name, names.size)
    const index = names.get(name)!
    const color = order[index % order.length]!
    const round = Math.floor(index / order.length) % 3
    return round === 0 ? chartColors[color] : chartAlpha(color, round === 1 ? 0.6 : 0.3)
  }
}

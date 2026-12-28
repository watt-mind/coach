import { chartColors, type ChartColor } from '~/utils/chart-colors'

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
 * colour it got first, so the charts of one page agree. Call it once per page and per kind of name.
 */
export const createSeriesColors = () => {
  const names = new Map<string, number>()

  return (name: string): string => {
    if (!names.has(name)) names.set(name, names.size)
    return chartColors[order[names.get(name)! % order.length]!]
  }
}

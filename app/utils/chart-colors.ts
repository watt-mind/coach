/**
 * The colours of data: charts, zones, sports and legends. Same values as the `data-*` colours in
 * app/assets/css/main.css, for places that need a string, such as Chart.js and SVG attributes.
 */
export const chartColors = {
  green: '#3d8f68',
  blue: '#4a7dc9',
  amber: '#e0ad48',
  orange: '#dd7d42',
  red: '#bd474e',
  purple: '#7f66c2',
  pink: '#c96a98',
  cyan: '#3f97a6',
  indigo: '#6872c2',
  gray: '#8b938e'
} as const

export type ChartColor = keyof typeof chartColors

/** Purple and red are too dim for a thin line on a dark card. */
const darkLines: Partial<Record<ChartColor, string>> = { purple: '#b3a3e6', red: '#e08f8f' }

export const chartLineColor = (color: ChartColor, isDark: boolean): string =>
  (isDark && darkLines[color]) || chartColors[color]

/** A data colour with transparency, for the area under a line or a band behind it. */
export const chartAlpha = (color: ChartColor, alpha: number): string => {
  const hex = chartColors[color]
  const channel = (start: number) => parseInt(hex.slice(start, start + 2), 16)
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${alpha})`
}

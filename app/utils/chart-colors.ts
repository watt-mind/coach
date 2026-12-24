/**
 * The colours of data: charts, zones, sports and legends. Same values as the `data-*` colours in
 * app/assets/css/main.css, for places that need a string, such as Chart.js and SVG attributes.
 */
export const chartColors = {
  green: '#0a9150',
  blue: '#1f6feb',
  amber: '#f2a20c',
  orange: '#f0641e',
  red: '#e0362c',
  purple: '#7c4ddb',
  pink: '#d63a8a',
  cyan: '#0c9db0',
  indigo: '#4f5fe0',
  gray: '#8b938e'
} as const

export type ChartColor = keyof typeof chartColors

/** Purple and red are too dim for a thin line on a dark card. */
const darkLines: Partial<Record<ChartColor, string>> = { purple: '#b49aff', red: '#ff8585' }

export const chartLineColor = (color: ChartColor, isDark: boolean): string =>
  (isDark && darkLines[color]) || chartColors[color]

/** A data colour with transparency, for the area under a line or a band behind it. */
export const chartAlpha = (color: ChartColor, alpha: number): string => {
  const hex = chartColors[color]
  const channel = (start: number) => parseInt(hex.slice(start, start + 2), 16)
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${alpha})`
}

import { shallowRef } from 'vue'
import type { ChartColor } from '~~/shared/colors/chart-color'
import tokens from '~~/shared/colors/tokens.json'

/**
 * The colours of data as strings, for places that cannot read CSS, such as Chart.js. The values
 * are in shared/colors/tokens.json; templates use the classes `bg-data-blue`, `text-data-blue`.
 *
 * They follow light and dark mode: read them where they are used, in a computed or a template, and
 * a chart gets its new colours when the mode changes. A constant would keep the colour it started
 * with.
 */
export type { ChartColor }

const isDark = shallowRef(false)

/** Called by app/plugins/chart-colors.client.ts. The server always draws the light colours. */
export const setDarkChartColors = (dark: boolean) => {
  isDark.value = dark
}

const names = Object.keys(tokens.light.data) as ChartColor[]

const palette = () => (isDark.value ? tokens.dark : tokens.light)

/** Areas, bars, dots and lines. */
export const chartColors = Object.defineProperties(
  {},
  Object.fromEntries(
    names.map((name) => [name, { enumerable: true, get: () => palette().data[name] }])
  )
) as Readonly<Record<ChartColor, string>>

/** Thin lines: amber is too pale for one on a white card. */
export const chartLineColor = (color: ChartColor): string =>
  (palette().line as Partial<Record<ChartColor, string>>)[color] ?? chartColors[color]

/** Z8, which some sports have above the seven zone colours. */
export const extraZoneColor = () => palette().zone8

/** A data colour with transparency, for the area under a line or a band behind it. */
export const chartAlpha = (color: ChartColor, alpha: number): string => {
  const hex = chartColors[color]
  const channel = (start: number) => parseInt(hex.slice(start, start + 2), 16)
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${alpha})`
}

import type { Chart, Plugin } from 'chart.js'

export type DescribeText = (key: string, params?: Record<string, string>) => string

const MAX_SERIES = 6
const MAX_POINTS = 12

function numberOf(point: unknown): number | null {
  const value =
    point && typeof point === 'object' ? ((point as any).y ?? (point as any).value) : point
  const number = Array.isArray(value) ? value[1] : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

const textLabel = (label: unknown) =>
  Array.isArray(label) ? label.join(' ') : typeof label === 'string' ? label : ''

/** What a chart shows, in words: a canvas says nothing to a screen reader. */
export function describeChart(
  chart: { config: any; data: any; isDatasetVisible?: (index: number) => boolean },
  text: DescribeText,
  locale = 'en'
): string {
  const format = (value: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(value) < 10 ? 2 : 0 }).format(
      value
    )
  const labels: string[] = (chart.data.labels ?? []).map(textLabel)
  const series = (chart.data.datasets ?? [])
    .map((dataset: any, index: number) => ({
      name: textLabel(dataset.label),
      values: (dataset.data ?? []).map(numberOf) as (number | null)[],
      visible: chart.isDatasetVisible?.(index) ?? !dataset.hidden
    }))
    .filter((item: any) => item.visible && item.values.some((value: any) => value !== null))

  const parts: string[] = [text(`chart_${chart.config.type ?? 'line'}`)]
  if (!series.length) return `${parts[0]}. ${text('chart_empty')}.`

  const named = labels.filter(Boolean)
  const fewPoints = named.length === labels.length && labels.length <= MAX_POINTS
  if (!fewPoints && named.length > 1) {
    parts.push(text('chart_range', { from: named[0]!, to: named.at(-1)! }))
  }

  for (const { name, values } of series.slice(0, MAX_SERIES)) {
    const numbers = values.filter((value: number | null): value is number => value !== null)
    const summary =
      fewPoints && labels.length
        ? values
            .flatMap((value: number | null, index: number) =>
              value === null || !labels[index] ? [] : [`${labels[index]} ${format(value)}`]
            )
            .join(', ')
        : text('chart_series', {
            last: format(numbers.at(-1)!),
            min: format(numbers.reduce((a: number, b: number) => Math.min(a, b))),
            max: format(numbers.reduce((a: number, b: number) => Math.max(a, b)))
          })
    if (summary) parts.push(name ? `${name}: ${summary}` : summary)
  }
  return `${parts.join('. ')}.`
}

/** Gives every chart canvas that has no `aria-label` of its own a description of its data. */
export function chartDescriptionPlugin(text: DescribeText, locale: () => string): Plugin {
  // What the text was made from, because hovering a chart also counts as an update.
  const described = new WeakMap<HTMLCanvasElement, unknown[]>()
  return {
    id: 'chartDescription',
    afterUpdate(chart: Chart) {
      const canvas = chart.canvas
      const before = canvas && described.get(canvas)
      if (!canvas || (canvas.hasAttribute('aria-label') && !before)) return
      const now = [
        locale(),
        chart.data.labels,
        chart.data.labels?.length,
        ...chart.data.datasets.flatMap((dataset, index) => [
          dataset.label,
          dataset.data,
          dataset.data?.length,
          dataset.data?.at(-1),
          chart.isDatasetVisible(index)
        ])
      ]
      if (before?.length === now.length && now.every((part, index) => part === before[index])) {
        return
      }
      described.set(canvas, now)
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', describeChart(chart, text, locale()))
    }
  }
}

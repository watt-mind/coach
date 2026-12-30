import { estimatePauseGapSeconds } from '../../../shared/sample-clock'

export interface HeartRateChartOptions {
  width: number
  height: number
  time?: number[] | null
  padding?: number
  transparent?: boolean
  framed?: boolean
  lineColor?: string
  glowColor?: string
}

const DEFAULT_PADDING = 32

export function buildHeartRateChartSvg(
  heartrate: Array<number | null | undefined>,
  options: HeartRateChartOptions
): string | null {
  const clock = options.time
  const time =
    clock &&
    clock.length >= heartrate.length &&
    clock.at(-1)! > clock[0]! &&
    clock.every((t, i) => Number.isFinite(t) && (!i || t >= clock[i - 1]!))
      ? clock
      : null
  const runs = heartRateRuns(heartrate, time)
  const values = runs.flatMap((run) => run.map((sample) => sample.value))
  if (values.length < 4) return null

  const width = options.width
  const height = options.height
  const padding = options.padding ?? DEFAULT_PADDING
  const innerWidth = Math.max(width - padding * 2, 1)
  const innerHeight = Math.max(height - padding * 2, 1)

  const minHr = Math.min(...values)
  const maxHr = Math.max(...values)
  const range = Math.max(maxHr - minHr, 1)

  // Each sample keeps its place in the recording, so an outage stays as wide as it was
  const lines = runs.map((run) =>
    run.map(({ index, value }) => {
      const position = time
        ? (time[index]! - time[0]!) / (time.at(-1)! - time[0]!)
        : index / (heartrate.length - 1)
      const x = padding + position * innerWidth
      const y = height - padding - ((value - minHr) / range) * innerHeight
      return { x: round(x), y: round(y) }
    })
  )

  const bottom = round(height - padding)
  const areaPath = lines
    .map((line) =>
      [
        `M ${line[0]!.x} ${line[0]!.y}`,
        ...line.slice(1).map(({ x, y }) => `L ${x} ${y}`),
        `L ${line.at(-1)!.x} ${bottom}`,
        `L ${line[0]!.x} ${bottom}`,
        'Z'
      ].join(' ')
    )
    .join(' ')

  // A single reading between two outages is drawn as a dot by the round line caps
  const polylines = (attributes: string) =>
    lines
      .map((line) => {
        const points = (line.length > 1 ? line : [line[0]!, line[0]!])
          .map(({ x, y }) => `${x},${y}`)
          .join(' ')
        return `<polyline points="${points}" fill="none" ${attributes} stroke-linecap="round" stroke-linejoin="round" />`
      })
      .join('')

  const grid = options.transparent
    ? ''
    : [0.25, 0.5, 0.75]
        .map((ratio) => {
          const y = round(padding + innerHeight * ratio)
          return `<line x1="${padding}" y1="${y}" x2="${width - padding}" y2="${y}" stroke="rgba(255,255,255,0.07)" stroke-width="1" stroke-dasharray="8 10" />`
        })
        .join('')

  const background =
    options.transparent || options.framed === false
      ? ''
      : `<rect x="0" y="0" width="${width}" height="${height}" rx="28" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.08)" />`

  return [
    `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
    '<defs>',
    '<linearGradient id="hr-area" x1="0%" y1="0%" x2="0%" y2="100%">',
    `<stop offset="0%" stop-color="${options.glowColor || 'rgba(239,68,68,0.45)'}" />`,
    `<stop offset="100%" stop-color="${options.glowColor || 'rgba(239,68,68,0)'}" />`,
    '</linearGradient>',
    '<filter id="hr-glow" x="-20%" y="-20%" width="140%" height="140%">',
    '<feGaussianBlur stdDeviation="6" />',
    '</filter>',
    '</defs>',
    background,
    grid,
    `<path d="${areaPath}" fill="url(#hr-area)" />`,
    polylines(
      `stroke="${options.glowColor || 'rgba(239,68,68,0.34)'}" stroke-width="12" filter="url(#hr-glow)"`
    ),
    polylines(`stroke="${options.lineColor || '#EF4444'}" stroke-width="5"`),
    '</svg>'
  ].join('')
}

/** The unbroken stretches of readings, thinned to about 240 samples in all. */
function heartRateRuns(values: Array<number | null | undefined>, time: number[] | null) {
  const runs: Array<Array<{ index: number; value: number }>> = []
  // Too short to see. A sensor that reports every few seconds only would else draw nothing but dots.
  const shortGap = time ? estimatePauseGapSeconds(time) : Math.max(3, values.length / 100)
  values.forEach((value, index) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return
    }
    const last = runs.at(-1)?.at(-1)
    if (!last || (time ? time[index]! - time[last.index]! : index - last.index - 1) > shortGap)
      runs.push([])
    runs.at(-1)!.push({ index, value })
  })

  const count = runs.reduce((sum, run) => sum + run.length, 0)
  const step = Math.ceil(count / 240)
  if (step <= 1) return runs
  return runs.map((run) => run.filter((_, i) => i === 0 || i === run.length - 1 || i % step === 0))
}

function round(value: number) {
  return value.toFixed(2)
}

import { chartAlpha } from '~/utils/chart-colors'
import type { RecoveryContextItem } from '~/types/recovery-context'

export type WellnessOverlayEvent = RecoveryContextItem

const LABEL_HEIGHT = 16

function toDateKey(value: string | Date | null | undefined) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
}

/** Journey events have a time of day; the charts need the athlete's day of it. */
export function withEventDays(
  events: RecoveryContextItem[],
  dayOf: (event: Pick<RecoveryContextItem, 'kind' | 'startAt'>) => string
) {
  return events.map((event) =>
    event.kind === 'journey_event'
      ? {
          ...event,
          startAt: dayOf(event),
          endAt: dayOf({ kind: event.kind, startAt: event.endAt })
        }
      : event
  )
}

function getVisibleRangeIndices(
  dateKeys: string[],
  event: RecoveryContextItem
): { start: number; end: number } | null {
  const eventStart = toDateKey(event.startAt)
  const eventEnd = toDateKey(event.endAt)
  if (!eventStart || !eventEnd) return null

  let start = -1
  let end = -1

  for (let index = 0; index < dateKeys.length; index++) {
    const dateKey = dateKeys[index]
    if (!dateKey) continue
    if (dateKey >= eventStart && dateKey <= eventEnd) {
      if (start === -1) start = index
      end = index
    }
  }

  if (start === -1 || end === -1) return null
  return { start, end }
}

function getCenter(xScale: any, index: number) {
  return xScale.getPixelForValue(index)
}

function getBoxBounds(xScale: any, index: number, count: number) {
  const center = getCenter(xScale, index)
  const previousCenter =
    index > 0
      ? getCenter(xScale, index - 1)
      : center - (count > 1 ? getCenter(xScale, 1) - center : xScale.width)
  const nextCenter =
    index < count - 1
      ? getCenter(xScale, index + 1)
      : center + (count > 1 ? center - getCenter(xScale, index - 1) : xScale.width)

  return {
    left: (previousCenter + center) / 2,
    right: (center + nextCenter) / 2
  }
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  top: number,
  bottom: number,
  event: RecoveryContextItem
) {
  const markerTop = top + 10
  const markerBottom = bottom - 8

  ctx.strokeStyle = event.color || chartAlpha('cyan', 0.45)
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x, markerTop)
  ctx.lineTo(x, markerBottom)
  ctx.stroke()

  ctx.fillStyle = event.color || chartAlpha('cyan', 0.85)
  ctx.beginPath()
  ctx.arc(x, markerTop + 6, 5, 0, Math.PI * 2)
  ctx.fill()
}

export const wellnessOverlayPlugin = {
  id: 'wellnessOverlays',
  beforeDatasetsDraw(chart: any, _args: unknown, pluginOptions: any) {
    const { chartArea, ctx, scales } = chart
    const events = (pluginOptions?.events || []) as RecoveryContextItem[]
    const dateKeys = (pluginOptions?.dateKeys || []) as string[]

    if (!chartArea || !ctx || !scales?.x || !events.length || !dateKeys.length) return

    const xScale = scales.x

    ctx.save()

    for (const event of events) {
      const visibleRange = getVisibleRangeIndices(dateKeys, event)
      if (!visibleRange) continue

      if (event.overlayStyle === 'marker' || !event.isRange) {
        const markerX = getCenter(xScale, visibleRange.start)
        drawMarker(ctx, markerX, chartArea.top, chartArea.bottom, event)
        continue
      }

      const startBounds = getBoxBounds(xScale, visibleRange.start, dateKeys.length)
      const endBounds = getBoxBounds(xScale, visibleRange.end, dateKeys.length)

      ctx.fillStyle = event.color || 'rgba(148, 163, 184, 0.12)'
      ctx.fillRect(
        startBounds.left,
        chartArea.top,
        endBounds.right - startBounds.left,
        chartArea.bottom - chartArea.top
      )
    }

    ctx.restore()
  },
  afterDatasetsDraw(chart: any, _args: unknown, pluginOptions: any) {
    const { chartArea, ctx, scales } = chart
    const events = (pluginOptions?.events || []) as RecoveryContextItem[]
    const dateKeys = (pluginOptions?.dateKeys || []) as string[]
    if (!chartArea || !ctx || !scales?.x || !events.length || !dateKeys.length) return
    // Labels stand above the plot, where no line runs through them. Without room there, the
    // tooltip is the only place that names the events.
    if (chartArea.top < LABEL_HEIGHT) return

    ctx.save()
    ctx.fillStyle = getComputedStyle(chart.canvas).getPropertyValue('--ui-text-muted') || '#64748b'
    ctx.font = `500 12px 'Inter Variable', system-ui, sans-serif`
    ctx.textBaseline = 'bottom'
    ctx.textAlign = 'left'

    // Labels that would run into the one before are left out; the tooltip names every event.
    let occupiedUntil = -Infinity
    const labels = events
      .flatMap((event) => {
        const range = getVisibleRangeIndices(dateKeys, event)
        if (!range) return []
        const isMarker = event.overlayStyle === 'marker' || !event.isRange
        if (!isMarker) {
          const left = getBoxBounds(scales.x, range.start, dateKeys.length).left
          const right = getBoxBounds(scales.x, range.end, dateKeys.length).right
          return right - left < 44 ? [] : [{ text: event.label, x: left }]
        }
        return [{ text: event.label, x: getCenter(scales.x, range.start) }]
      })
      .sort((a, b) => a.x - b.x)

    for (const label of labels) {
      const width = ctx.measureText(label.text).width
      // Near the right edge the label goes on the left, or the canvas would cut it off.
      const x = label.x + width <= chartArea.right ? label.x : chartArea.right - width
      if (x < occupiedUntil) continue
      ctx.fillText(label.text, x, chartArea.top - 2)
      occupiedUntil = x + width + 8
    }
    ctx.restore()
  }
}

export function getWellnessEventsForDate(
  events: RecoveryContextItem[],
  value: string | Date | null | undefined
) {
  const dateKey = toDateKey(value)
  if (!dateKey) return []

  return events.filter((event) => {
    const start = toDateKey(event.startAt)
    const end = toDateKey(event.endAt)
    return Boolean(start && end) && start! <= dateKey && end! >= dateKey
  })
}

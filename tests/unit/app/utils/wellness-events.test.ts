// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import {
  getWellnessEventsForDate,
  wellnessOverlayPlugin
} from '../../../../app/utils/wellness-events'

const marker = (label: string, startAt?: unknown, endAt?: unknown) =>
  ({ label, startAt, endAt, isRange: false }) as any

const valid = marker('Sick', '2026-01-02', '2026-01-02')
const invalid = [
  marker('Missing'),
  marker('Null', null, null),
  marker('Garbage start', 'not-a-date', '2026-01-02'),
  marker('Garbage end', '2026-01-02', 'not-a-date'),
  // Chart.js's own `events` option is a list of event names
  'mousemove' as any,
  'click' as any
]

function draw(events: unknown[], top = 20) {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 20 }))
  }
  const chart = {
    ctx,
    canvas: document.createElement('canvas'),
    chartArea: { top, bottom: 100, right: 300 },
    scales: { x: { width: 300, getPixelForValue: (index: number) => index * 100 } }
  }
  const options = { events, dateKeys: ['2026-01-01', '2026-01-02', '2026-01-03'] }
  wellnessOverlayPlugin.beforeDatasetsDraw(chart, {}, options)
  wellnessOverlayPlugin.afterDatasetsDraw(chart, {}, options)
  return ctx
}

describe('wellness events with unusable dates', () => {
  it('draws nothing for entries without parseable dates', () => {
    const ctx = draw(invalid)

    expect(ctx.fillText).not.toHaveBeenCalled()
    expect(ctx.fillRect).not.toHaveBeenCalled()
    expect(ctx.stroke).not.toHaveBeenCalled()
  })

  it('still draws the valid events in the same list', () => {
    const ctx = draw([...invalid, valid])

    expect(ctx.fillText).toHaveBeenCalledExactlyOnceWith('Sick', 100, 18)
  })

  it('names an event above the plot only where there is room', () => {
    expect(draw([valid], 4).fillText).not.toHaveBeenCalled()
  })

  it('leaves out a name that would run into the one before', () => {
    const wide = { ...valid, label: 'Also sick' }

    expect(draw([valid, wide]).fillText).toHaveBeenCalledTimes(1)
  })

  it('leaves unusable entries and dates out of a day lookup', () => {
    expect(getWellnessEventsForDate([...invalid, valid], '2026-01-02')).toEqual([valid])
    expect(getWellnessEventsForDate([valid], 'not-a-date')).toEqual([])
  })
})

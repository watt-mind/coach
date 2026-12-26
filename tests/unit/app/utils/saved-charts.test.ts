import { describe, expect, it } from 'vitest'
import { toLibraryWidget, withSavedDefinition } from '../../../../app/utils/saved-charts'

const saved = {
  id: 'chart',
  name: 'Weekly TSS',
  config: {
    source: 'workouts',
    type: 'bar',
    grouping: 'weekly',
    timeRange: { type: 'rolling', value: '90d' },
    metrics: [{ field: 'tss', aggregation: 'sum' }]
  }
}

describe('saved charts (CW-1431)', () => {
  it('shows the saved definition of a pinned chart, with the name and range of the dashboard', () => {
    const pinned = {
      id: 'chart',
      instanceId: 'i',
      name: 'My load',
      source: 'workouts',
      type: 'line',
      visualType: 'line',
      grouping: 'daily',
      metrics: [{ field: 'durationSec', aggregation: 'sum' }],
      timeRange: { type: 'rolling', value: '30d' },
      timeRangeMode: 'override'
    }

    expect(withSavedDefinition(pinned, [saved])).toEqual({
      ...pinned,
      type: 'bar',
      visualType: 'bar',
      grouping: 'weekly',
      metrics: saved.config.metrics
    })
  })

  it('keeps the chart type chosen when the chart was pinned', () => {
    const pinned = { ...toLibraryWidget(saved), visualType: 'stackedBar' }

    expect(withSavedDefinition(pinned, [saved]).visualType).toBe('stackedBar')
  })

  it('follows the saved chart type in dashboards that stored a chart without its look', () => {
    const { source, metrics } = saved.config
    const pinned = { id: 'chart', source, type: 'line', metrics }

    expect(withSavedDefinition(pinned, [saved]).visualType).toBe('bar')
  })

  it('leaves presets, deleted charts and charts without a configuration alone', () => {
    const preset = { id: 'system-weekly-load', metrics: [] }

    expect(withSavedDefinition(preset, [saved])).toBe(preset)
    expect(withSavedDefinition(preset, undefined)).toBe(preset)
    expect(withSavedDefinition(preset, [{ id: 'system-weekly-load', config: null }])).toBe(preset)
  })

  it('lists a saved chart that has no configuration', () => {
    expect(toLibraryWidget({ id: 'x', name: 'Old', config: null }).visualType).toBe('line')
  })
})

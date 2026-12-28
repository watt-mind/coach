// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import tokens from '#shared/colors/tokens.json'
import * as overlays from '~/composables/useAnalyticsOverlays'
import BaseWidget from '~/components/analytics/BaseWidget.vue'
import { setDarkChartColors } from '~/utils/chart-colors'

import { ref } from 'vue'

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return { useTranslate: () => ({ t: ref((key: string) => key) }) }
})
vi.mock('~/composables/useTheme', () => ({
  useTheme: () => ({ isDark: { value: false }, colors: { value: { chartTooltip: {} } } })
}))
vi.mock('~/composables/useFormat', () => ({
  useFormat: () => ({ getUserLocalDate: () => new Date('2026-06-15T00:00:00.000Z') })
}))

const realtime = vi.hoisted(() => ({ changed: [] as Array<() => void> }))
vi.mock('~/composables/useActivityRealtime', () => ({
  useActivityRealtime: (onRefresh: () => void) => realtime.changed.push(onRefresh)
}))

enableAutoUnmount(afterEach)
afterEach(() => setDarkChartColors(false))

describe('custom chart', () => {
  it.each([
    ['a recorded stream', { mode: 'stream' }, false],
    ['a trend over days', undefined, true]
  ])('connects across missing points only in %s', async (_, analysis, spans) => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        labels: ['1', '2', '3'],
        datasets: [{ label: 'HR', data: [1, null, 3] }]
      })
    )
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: { config: { name: 'HR', type: 'line', analysis } as any }
    })
    await flushPromises()

    const [dataset] = wrapper.findComponent({ name: 'ChartRenderer' }).props('data').datasets
    expect(dataset.spanGaps).toBe(spans)
  })

  it('joins the line of a recorded stream except across an outage', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        labels: ['1', '2', '3', '4', '5', '6'],
        datasets: [{ label: 'HR', data: [1, null, 3, null, null, 6], outages: [[2, 5]] }]
      })
    )
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: { config: { name: 'HR', type: 'line', analysis: { mode: 'stream' } } as any }
    })
    await flushPromises()

    const [dataset] = wrapper.findComponent({ name: 'ChartRenderer' }).props('data').datasets
    expect(dataset.spanGaps).toBe(true)
    const colors = [0, 1, 2, 3, 4].map((p0DataIndex) =>
      dataset.segment.borderColor({ p0DataIndex })
    )
    expect(colors).toEqual([undefined, undefined, 'transparent', 'transparent', 'transparent'])
  })

  it('aligns a decade of daily trend points in one pass, keeping missing dates empty', async () => {
    const data = Array.from({ length: 3650 }, (_, i) => (i === 20 ? null : i))
    const labels = data.map((_, i) => String(i))
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ labels, datasets: [{ label: 'Form', data }] })
    )
    const original = overlays.useAnalyticsOverlays()
    let reads = 0
    using spy = vi.spyOn(overlays, 'useAnalyticsOverlays').mockReturnValue({
      ...original,
      calculateRegression(points) {
        return original.calculateRegression(points).map((point) => ({
          get x() {
            reads++
            return point.x
          },
          y: point.y
        }))
      }
    })
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: {
        config: {
          name: 'Form',
          type: 'line',
          metrics: [{ field: 'tsb' }],
          settings: { showRegression: true }
        }
      }
    })
    await flushPromises()
    expect(wrapper.findComponent({ name: 'ChartRenderer' }).props('data').datasets[1].data).toEqual(
      data
    )
    expect(spy).toHaveBeenCalled()
    expect(reads).toBeLessThanOrEqual(labels.length * 2)
  })

  it('takes the colours of the new mode without asking the server again', async () => {
    const fetch = vi.fn().mockResolvedValue({
      labels: ['Mon', 'Tue'],
      datasets: [
        { label: 'Form', data: [1, 2] },
        { label: 'Other', data: [3, 4] }
      ]
    })
    vi.stubGlobal('$fetch', fetch)
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: { config: { name: 'Form', type: 'line', metrics: [{ field: 'tsb' }] } }
    })
    await flushPromises()
    const lines = () =>
      wrapper
        .findComponent({ name: 'ChartRenderer' })
        .props('data')
        .datasets.map((dataset: { borderColor: string }) => dataset.borderColor)
    expect(lines()).toEqual([tokens.light.line.amber, tokens.light.data.blue])

    setDarkChartColors(true)
    await flushPromises()
    expect(lines()).toEqual([tokens.dark.line.amber, tokens.dark.data.blue])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('draws the colours that the server names', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        labels: ['Z1', 'Z2'],
        datasets: [
          { label: 'Zones', type: 'bar', data: [60, 40], borderColor: ['green', 'amber'] },
          { label: 'Average', type: 'line', data: [1, 2], color: 'amber' },
          { label: 'Load', type: 'bar', data: [1, 2], color: 'amber' },
          { label: 'Old widget', type: 'line', data: [1, 2], color: '#123456' }
        ],
        annotations: [
          { type: 'line', scaleID: 'y', value: 250, label: 'FTP', borderColor: 'amber' }
        ]
      })
    )
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: { config: { name: 'Zones', type: 'bar' } }
    })
    await flushPromises()
    const chart = () => wrapper.findComponent({ name: 'ChartRenderer' }).props('data')

    for (const mode of ['light', 'dark'] as const) {
      setDarkChartColors(mode === 'dark')
      await flushPromises()
      const { data, line } = tokens[mode]
      const [zones, average, load, old] = chart().datasets
      expect(zones.borderColor).toEqual([data.green, data.amber])
      expect(zones.backgroundColor).toEqual([`${data.green}cc`, `${data.amber}cc`])
      expect(average.borderColor).toBe(line.amber)
      expect(load.borderColor).toBe(data.amber)
      expect(old.borderColor).toBe('#123456')
      expect(chart().annotations['response-0'].borderColor).toBe(line.amber)
    }
  })

  it('translates why a chart cannot be shown', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        datasets: [],
        unsupportedReason: 'Set a threshold pace to see pace zones.'
      })
    )
    const wrapper = mount(BaseWidget, { shallow: true, props: { config: { type: 'bar' } } })
    await flushPromises()

    expect(wrapper.text()).toContain('chart_needs_threshold_pace')
  })

  it('puts the weeks of the previous period under the same weeks of this one', async () => {
    const answer = (labels: string[], data: number[]) => ({
      labels,
      datasets: [{ label: 'TSS', data }]
    })
    const current = Promise.withResolvers<ReturnType<typeof answer>>()
    const fetch = vi
      .fn()
      .mockReturnValueOnce(current.promise)
      .mockResolvedValueOnce(answer(['2026-05-11', '2026-05-25'], [10, 30]))
    vi.stubGlobal('$fetch', fetch)
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: {
        config: {
          type: 'bar',
          grouping: 'weekly',
          timeRange: {
            type: 'fixed',
            startDate: '2026-06-01T00:00:00.000Z',
            endDate: '2026-06-21T23:59:59.999Z'
          },
          availableOverlays: [
            { id: 'previous-period', label: 'Prior period', type: 'previousPeriod' }
          ],
          defaultOverlays: ['previous-period']
        }
      }
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    current.resolve(answer(['2026-06-01', '2026-06-08', '2026-06-15'], [1, 2, 3]))
    await flushPromises()

    expect(fetch.mock.calls[1]![1].body.timeRange).toEqual({
      startDate: '2026-05-11T00:00:00.000Z',
      endDate: '2026-05-31T23:59:59.999Z'
    })
    const { datasets } = wrapper.findComponent({ name: 'ChartRenderer' }).props('data')
    expect(datasets[1].data).toEqual([10, null, 30])
  })

  it.each([
    ['normalizedPower', 'W', 'tss', 'tss', ['y', 'y1']],
    ['trainingLoad', 'load', 'tss', 'tss', ['y', 'y']]
  ])('puts %s (%s) and %s on fitting axes', async (first, y, second, y1, axes) => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        labels: ['Ride'],
        datasets: [
          { label: 'First', data: [1] },
          { label: 'Second', data: [2] }
        ]
      })
    )
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: {
        config: {
          name: 'Comparison',
          visualType: 'bar',
          comparison: { type: 'workouts', mode: 'summary' },
          metrics: [{ field: first }, { field: second }],
          units: { y, y1, datasets: [y, y1] }
        }
      }
    })
    await flushPromises()
    const { datasets } = wrapper.findComponent({ name: 'ChartRenderer' }).props('data')
    expect(datasets.map((dataset: { yAxisID: string }) => dataset.yAxisID)).toEqual(axes)
  })

  it('draws the recovery events of the days in the chart', async () => {
    const event = (kind: string, startAt: string) => ({
      kind,
      label: kind,
      startAt,
      endAt: startAt
    })
    const fetch = vi.fn(async (url: string) =>
      url === '/api/recovery-context'
        ? [
            event('wellness', '2026-01-05T00:00:00.000Z'),
            event('daily_checkin', '2026-01-06T00:00:00.000Z')
          ]
        : { labels: ['2026-01-05'], datasets: [{ label: 'HRV', data: [50] }] }
    )
    vi.stubGlobal('$fetch', fetch)
    const range = { startDate: '2026-01-01T00:00:00.000Z', endDate: '2026-01-31T23:59:59.999Z' }
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: {
        config: {
          type: 'line',
          source: 'wellness',
          scope: { target: 'self' },
          timeRange: { type: 'fixed', ...range },
          availableOverlays: [{ id: 'events', label: 'Context events', type: 'wellnessEvents' }],
          defaultOverlays: ['events']
        }
      }
    })
    await flushPromises()

    expect(fetch).toHaveBeenCalledWith('/api/recovery-context', { query: range })
    const events = wrapper.findComponent({ name: 'ChartRenderer' }).props('wellnessEvents')
    expect(events).toMatchObject([
      { startAt: '2026-01-05T00:00:00.000Z', endAt: '2026-01-05T00:00:00.000Z' }
    ])
  })

  it('keeps the recovery events of the period on screen when older ones arrive late', async () => {
    const answers: Array<(items: unknown[]) => void> = []
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) =>
        url === '/api/recovery-context'
          ? new Promise((resolve) => answers.push(resolve))
          : Promise.resolve({ labels: ['Mon'], datasets: [{ label: 'HRV', data: [50] }] })
      )
    )
    const config = (month: string) => ({
      type: 'line',
      source: 'wellness',
      scope: { target: 'self' },
      timeRange: {
        type: 'fixed',
        startDate: `2026-${month}-01T00:00:00.000Z`,
        endDate: `2026-${month}-28T23:59:59.999Z`
      },
      availableOverlays: [{ id: 'events', label: 'Context events', type: 'wellnessEvents' }],
      defaultOverlays: ['events']
    })
    const event = (month: string) => ({ kind: 'wellness', startAt: `2026-${month}-05` })
    const wrapper = mount(BaseWidget, { shallow: true, props: { config: config('01') } })
    await flushPromises()
    await wrapper.setProps({ config: config('02') })
    await flushPromises()
    answers[1]!([event('02')])
    await flushPromises()
    answers[0]!([event('01')])
    await flushPromises()

    const events = wrapper.findComponent({ name: 'ChartRenderer' }).props('wellnessEvents')
    expect(events).toHaveLength(1)
    expect(events![0]!.startAt).toContain('2026-02-05')
  })

  it('returns to the first period while another one is loading', async () => {
    const answers: Array<(points: number[]) => void> = []
    vi.stubGlobal(
      '$fetch',
      vi.fn(
        () =>
          new Promise((resolve) =>
            answers.push((data) => resolve({ labels: ['Mon'], datasets: [{ label: 'TSS', data }] }))
          )
      )
    )
    const config = (value: string) => ({ type: 'bar', timeRange: { type: 'rolling', value } })
    const wrapper = mount(BaseWidget, { shallow: true, props: { config: config('30d') } })
    answers[0]!([30])
    await flushPromises()
    await wrapper.setProps({ config: config('90d') })
    await wrapper.setProps({ config: config('30d') })
    answers[1]!([90])
    answers[2]?.([30])
    await flushPromises()

    const chart = wrapper.findComponent({ name: 'ChartRenderer' }).props('data')
    expect(chart.datasets[0].data).toEqual([30])
  })
})

it('discards the pending shorter range when returning to the displayed range', async () => {
  const result = (label: string) => ({ labels: [label], datasets: [{ label: 'Form', data: [1] }] })
  const pending = Promise.withResolvers<ReturnType<typeof result>>()
  const fetch = vi
    .fn()
    .mockResolvedValue(result('90'))
    .mockResolvedValueOnce(result('90'))
    .mockReturnValueOnce(pending.promise)
  vi.stubGlobal('$fetch', fetch)
  const config = (value: string) => ({
    name: 'Form',
    type: 'line',
    metrics: [{ field: 'tsb' }],
    timeRange: { type: 'rolling', value }
  })
  const wrapper = mount(BaseWidget, { shallow: true, props: { config: config('90d') } })
  await flushPromises()
  await wrapper.setProps({ config: config('30d') })
  await wrapper.setProps({ config: config('90d') })
  pending.resolve(result('30'))
  await flushPromises()
  expect(wrapper.findComponent({ name: 'ChartRenderer' }).props('data').labels).toEqual(['90'])
  wrapper.unmount()
})

it('requests event markers for the selected historical dates', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ labels: [], datasets: [] })
    .mockResolvedValueOnce([])
  vi.stubGlobal('$fetch', fetch)
  const timeRange = {
    type: 'fixed',
    startDate: '2026-03-01T00:00:00.000Z',
    endDate: '2026-03-07T23:59:59.999Z'
  }
  const wrapper = mount(BaseWidget, {
    shallow: true,
    props: {
      config: {
        name: 'History',
        type: 'line',
        metrics: [],
        source: 'wellness',
        scope: { target: 'self' },
        timeRange,
        defaultOverlays: ['events'],
        availableOverlays: [{ id: 'events', type: 'wellnessEvents' }]
      }
    }
  })
  await flushPromises()
  expect(fetch).toHaveBeenCalledWith('/api/recovery-context', {
    query: { startDate: timeRange.startDate, endDate: timeRange.endDate }
  })
  wrapper.unmount()
})
const localDay = ref(new Date('2026-06-15'))
vi.mock('~/composables/useAthleteDay', () => ({
  useAthleteDay: () => ({ localDay, timezone: ref('UTC') })
}))
it('refreshes rolling widgets when the athlete day advances', async () => {
  const fetch = vi.fn().mockResolvedValue({ labels: [], datasets: [] })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = mount(BaseWidget, {
    shallow: true,
    props: { config: { type: 'line', timeRange: { type: 'rolling', value: '30d' } } }
  })
  await flushPromises()
  localDay.value = new Date('2026-06-16')
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls[1]?.[1].body.timeRange.endDate).toBe('2026-06-16T23:59:59.999Z')
  await wrapper.setProps({
    config: {
      type: 'line',
      timeRange: { type: 'fixed', startDate: '2026-03-01', endDate: '2026-03-07' }
    }
  })
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(3)
  localDay.value = new Date('2026-06-17')
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(3)
  wrapper.unmount()
})

it('keeps the new markers when an earlier overlay request finishes last', async () => {
  const first = Promise.withResolvers<unknown[]>()
  const points = { labels: ['Day'], datasets: [{ label: 'Form', data: [1] }] }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(points)
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(points)
    .mockResolvedValueOnce([{ id: 'current' }])
  vi.stubGlobal('$fetch', fetch)
  const config = (value: string) => ({
    name: 'Recovery',
    type: 'line',
    metrics: [],
    source: 'wellness',
    scope: { target: 'self' },
    timeRange: { type: 'rolling', value },
    defaultOverlays: ['events'],
    availableOverlays: [{ id: 'events', type: 'wellnessEvents' }]
  })
  const wrapper = mount(BaseWidget, { shallow: true, props: { config: config('30d') } })
  await flushPromises()
  await wrapper.setProps({ config: config('90d') })
  await flushPromises()
  const markers = () => wrapper.findComponent({ name: 'ChartRenderer' }).props('wellnessEvents')
  expect(markers()).toEqual([{ id: 'current' }])
  first.resolve([{ id: 'stale' }])
  await flushPromises()
  expect(markers()).toEqual([{ id: 'current' }])
})

const chartOf = async (config: Record<string, unknown>, datasets: object[]) => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ labels: ['a', 'b', 'c', 'd'], datasets }))
  const wrapper = mount(BaseWidget, { shallow: true, props: { config } })
  await flushPromises()
  return wrapper.findComponent({ name: 'ChartRenderer' }).props()
}
const series = (label: string, extra: object = {}) => ({ label, data: [1, 2, 3, 4], ...extra })
const axes = (chart: any) => chart.data.datasets.map((set: any) => set.yAxisID)

describe('axes of a combo chart', () => {
  const rolling = {
    availableOverlays: [{ id: 'r', label: '4W', type: 'rollingAverage', window: 4 }],
    defaultOverlays: ['r']
  }

  it('keeps each average on the axis of its series', async () => {
    const chart = await chartOf(
      {
        visualType: 'combo',
        styling: { datasetTypes: ['bar', 'line'] },
        units: { y: 'duration', y1: 'tss', datasets: ['duration', 'tss'] },
        ...rolling
      },
      [series('Duration'), series('TSS')]
    )

    expect(axes(chart)).toEqual(['y', 'y1', 'y', 'y1'])
  })

  it.each([
    [
      ['W', 'bpm'],
      ['y', 'y1']
    ],
    [
      ['h', 'h'],
      ['y', 'y']
    ]
  ])('draws two lines in %s on %s', async (datasets, expected) => {
    const chart = await chartOf({ visualType: 'combo', units: { datasets } }, [
      series('First', { type: 'line' }),
      series('Second', { type: 'line' })
    ])

    expect(axes(chart)).toEqual(expected)
  })

  it('repeats the units of the metrics for each athlete', async () => {
    const chart = await chartOf(
      {
        visualType: 'combo',
        scope: { target: 'athletes' },
        metrics: [
          { field: 'calories', aggregation: 'avg' },
          { field: 'caloriesGoal', aggregation: 'avg' }
        ],
        units: { y: 'kcal', y1: 'kcal', datasets: ['kcal', 'kcal'] }
      },
      ['A', 'A goal', 'B', 'B goal'].map((label) => series(label))
    )

    expect(axes(chart)).toEqual(['y', 'y', 'y', 'y'])
  })

  it('shows a count of durations as a number of sessions', async () => {
    const chart = await chartOf(
      { type: 'line', metrics: [{ field: 'durationSec', aggregation: 'count' }] },
      [series('Duration')]
    )

    expect(chart.axisUnits!.y).toBe('sessions')
    expect((chart.data as any).datasets[0].unit).toBe('sessions')
  })
})

it('fetches once when a hidden tab is seen again after workouts changed', async () => {
  const fetch = vi.fn().mockResolvedValue({ labels: ['a'], datasets: [series('TSS')] })
  vi.stubGlobal('$fetch', fetch)
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  const show = (state: 'hidden' | 'visible') => {
    visibility.mockReturnValue(state)
    document.dispatchEvent(new Event('visibilitychange'))
  }
  realtime.changed.length = 0
  mount(BaseWidget, { shallow: true, props: { config: { type: 'bar' } } })
  await flushPromises()

  show('hidden')
  realtime.changed.forEach((changed) => changed())
  realtime.changed.forEach((changed) => changed())
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(1)

  show('visible')
  await flushPromises()
  show('hidden')
  show('visible')
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(2)
  visibility.mockRestore()
})

describe('difference overlay of a saved chart', () => {
  it.each([
    ['series of one unit', ['carbs', 'carbsGoal'], 3],
    ['milliseconds and beats', ['hrv', 'restingHr'], 2]
  ])('is calculated only for %s', async (_, fields, series) => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        labels: ['1'],
        datasets: [
          { label: 'A', data: [70] },
          { label: 'B', data: [50] }
        ]
      })
    )
    const wrapper = mount(BaseWidget, {
      shallow: true,
      props: {
        config: {
          name: 'A and B',
          type: 'line',
          metrics: fields.map((field) => ({ field })),
          settings: { showDelta: true }
        } as any
      }
    })
    await flushPromises()

    const chart = wrapper.findComponent({ name: 'ChartRenderer' }).props('data')
    expect(chart.datasets).toHaveLength(series)
  })
})

it('keeps one pending query when the dashboard rebuilds an equivalent widget', async () => {
  const pending = Promise.withResolvers<unknown>()
  const fetch = vi.fn().mockReturnValue(pending.promise)
  vi.stubGlobal('$fetch', fetch)
  const config = { name: 'Form', type: 'line', metrics: [{ field: 'tsb' }] }
  const wrapper = mount(BaseWidget, { shallow: true, props: { config } })
  await wrapper.setProps({ config: { ...config } })
  await wrapper.setProps({ config: { ...config } })
  pending.resolve({ labels: ['Mon'], datasets: [{ label: 'Form', data: [1] }] })
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(wrapper.findComponent({ name: 'ChartRenderer' }).props('data').labels).toEqual(['Mon'])
})

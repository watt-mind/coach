// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ChartRenderer from '~/components/analytics/ChartRenderer.vue'
import { useAnalyticsBus } from '~/composables/useAnalyticsBus'

/** Stands for the chart library, whose zoom plugin calls onZoomComplete at the end of a reset. */
const chart = vi.hoisted(() => ({ options: undefined as any, resetZoom: undefined as any }))
vi.mock('vue-chartjs', () => {
  const Line = {
    props: ['data', 'options'],
    setup(props: any, { expose }: any) {
      expose({
        chart: {
          resetZoom: () => chart.resetZoom(),
          toBase64Image: () => 'data:image/png;base64,AA=='
        }
      })
      return () => {
        chart.options = props.options
        return null
      }
    }
  }
  return { Line, Bar: Line, Scatter: Line, Radar: Line }
})
vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return {
    useTranslate: () => ({ t: ref((key: string) => key) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})
vi.mock('~/composables/useTheme', () => ({
  useTheme: () => ({ isDark: { value: false }, colors: { value: { chartTooltip: {} } } })
}))
vi.mock('~/composables/useDistanceUnits', () => ({
  useDistanceUnits: () => ({ units: { value: 'Kilometers' } })
}))
vi.mock('~/stores/user', () => ({ useUserStore: () => ({ profile: { weightUnits: 'Pounds' } }) }))
vi.mock('chartjs-plugin-zoom', () => ({ default: { id: 'zoom' } }))

const zoomed = { chart: { scales: { x: { min: 60, max: 120 } } } }

it('picks a range of the workout only when the athlete zooms', async () => {
  const picked = vi.fn()
  const { off } = useAnalyticsBus().onZoom(picked)
  const zoomComplete = () => chart.options.plugins.zoom.zoom.onZoomComplete(zoomed)
  chart.resetZoom = vi.fn(zoomComplete)
  const data = () => ({ labels: [], datasets: [{ label: 'Power', data: [] }] })
  const wrapper = mount(ChartRenderer, {
    props: {
      data: data(),
      config: { analysis: { workoutId: 'w1', mode: 'stream', alignment: 'distance' } },
      axisUnits: { x: '', y: 'W', y1: '' },
      visualType: 'line'
    }
  })
  await vi.waitFor(() => expect(chart.options.plugins.zoom).toBeDefined())

  await wrapper.setProps({ data: data() })
  await flushPromises()
  expect(chart.resetZoom).toHaveBeenCalledTimes(1)
  expect(picked).not.toHaveBeenCalled()

  zoomComplete()
  // A pinned chart reports its own unit, whatever the main chart shows.
  expect(picked).toHaveBeenCalledExactlyOnceWith({
    startX: 60,
    endX: 120,
    alignment: 'distance',
    workoutId: 'w1'
  })

  // Peak power has the length of an effort on this axis.
  await wrapper.setProps({ config: { analysis: { workoutId: 'w1', mode: 'summary' } } })
  zoomComplete()
  expect(picked).toHaveBeenCalledTimes(1)
  off()
})

it('reads the value of a horizontal bar from its length', async () => {
  mount(ChartRenderer, {
    props: {
      data: { labels: ['Ride', 'Run'], datasets: [{ label: 'Hours', data: [12.5, 3] }] },
      config: {},
      axisUnits: { x: 'h', y: '', y1: '' },
      visualType: 'horizontalBar'
    }
  })
  await flushPromises()

  const { label } = chart.options.plugins.tooltip.callbacks
  expect(label({ dataset: { label: 'Hours' }, parsed: { x: 12.5, y: 0 } })).toBe('Hours: 12.5 h')
  expect(chart.options.interaction.axis).toBe('y')
})

it('gives two metrics their own named axes and shows a missing value as missing', async () => {
  mount(ChartRenderer, {
    props: {
      data: {
        labels: ['Ride', 'Run'],
        datasets: [
          { label: 'Normalized Power', unit: 'W', yAxisID: 'y', data: [210, null] },
          { label: 'TSS', unit: 'tss', yAxisID: 'y1', data: [80, 40] }
        ]
      },
      config: {},
      axisUnits: { x: '', y: 'W', y1: 'tss' },
      visualType: 'bar'
    }
  })
  await flushPromises()

  const { y, y1 } = chart.options.scales
  expect(y.title.text).toBe('Normalized Power (W)')
  expect(y1.title.text).toBe('TSS')
  expect(y1.ticks.callback(80, 0, [])).toBe('80')

  const label = chart.options.plugins.tooltip.callbacks.label
  const dataset = { label: 'Normalized Power', unit: 'W' }
  expect(label({ dataset, parsed: { x: 1, y: null } })).toBe('Normalized Power: —')
  expect(label({ dataset, parsed: { x: 0, y: 210 } })).toBe('Normalized Power: 210 W')
})

it('has a second axis only for data that uses it (CW-1325)', async () => {
  const data = (yAxisID: string) => ({
    labels: ['Mon'],
    datasets: [{ label: 'HRV', data: [50], yAxisID }]
  })
  const wrapper = mount(ChartRenderer, {
    props: {
      data: null,
      config: {},
      axisUnits: { x: '', y: 'ms', y1: 'bpm' },
      visualType: 'combo'
    }
  })
  await wrapper.setProps({ data: data('y') })
  await flushPromises()
  expect(chart.options.scales).not.toHaveProperty('y1')

  await wrapper.setProps({ data: data('y1') })
  await flushPromises()
  expect(chart.options.scales).toHaveProperty('y1')
})

it('labels body mass ticks and tooltips in pounds and downloads the rendered chart', async () => {
  const wrapper = mount(ChartRenderer, {
    global: { stubs: { UButton: { template: '<button />' } } },
    props: {
      config: {},
      axisUnits: { x: '', y: 'kg', y1: '' },
      visualType: 'line',
      data: { labels: ['Today'], datasets: [{ label: 'Weight', unit: 'kg', data: [70] }] }
    }
  })
  expect(chart.options.scales.y.title.text).toBe('lbs')
  expect(chart.options.scales.y.ticks.callback(70, 0, [])).toContain('154.3 lbs')
  expect(
    chart.options.plugins.tooltip.callbacks.label({
      dataset: { label: 'Weight', unit: 'kg' },
      parsed: { y: 70 }
    })
  ).toContain('154.3 lbs')
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    await flushPromises()
    await wrapper.get('button').trigger('click')
    expect(download.mock.instances[0]).toMatchObject({
      download: 'weight.png',
      href: 'data:image/png;base64,AA=='
    })
  } finally {
    download.mockRestore()
  }
  wrapper.unmount()
})

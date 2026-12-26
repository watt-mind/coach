// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import tokens from '#shared/colors/tokens.json'
import BaseWidget from '~/components/analytics/BaseWidget.vue'
import { setDarkChartColors } from '~/utils/chart-colors'

vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return { useTranslate: () => ({ t: ref((key: string) => key) }) }
})
vi.mock('~/composables/useTheme', () => ({
  useTheme: () => ({ isDark: { value: false }, colors: { value: { chartTooltip: {} } } })
}))

afterEach(() => setDarkChartColors(false))

describe('custom chart', () => {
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
})

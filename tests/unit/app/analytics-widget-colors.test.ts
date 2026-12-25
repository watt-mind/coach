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
  useTheme: () => ({ isDark: { value: false }, colors: { value: {} } })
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
})

// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { h, ref, withDirectives, nextTick } from 'vue'
import texts from '~/i18n/en/a11y.json'
import { mount } from '@vue/test-utils'
import { chartDescriptionPlugin, describeChart } from '~/utils/chart-description'

vi.stubGlobal('defineNuxtPlugin', (plugin: unknown) => plugin)
const { press } = await import('~/plugins/press')

function box(enabled = ref<boolean | undefined>(undefined)) {
  const onClick = vi.fn()
  const wrapper = mount({
    render: () => withDirectives(h('div', { onClick }, [h('input')]), [[press, enabled.value]])
  })
  return { wrapper, onClick, enabled }
}

describe('v-press', () => {
  it('works with Enter and Space like a button', async () => {
    const { wrapper, onClick } = box()
    expect(wrapper.attributes()).toMatchObject({ role: 'button', tabindex: '0' })
    await wrapper.trigger('keydown', { key: 'Enter' })
    await wrapper.trigger('keydown', { key: ' ' })
    await wrapper.trigger('keydown', { key: 'a' })
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('leaves keys typed in a field inside the box alone', async () => {
    const { wrapper, onClick } = box()
    await wrapper.find('input').trigger('keydown', { key: ' ' })
    expect(onClick).not.toHaveBeenCalled()
  })

  it('turns off with false', async () => {
    const { wrapper, onClick, enabled } = box(ref<boolean | undefined>(true))
    enabled.value = false
    await nextTick()
    expect(wrapper.attributes('role')).toBeUndefined()
    await wrapper.trigger('keydown', { key: 'Enter' })
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('describeChart', () => {
  const text = (key: string, params: Record<string, string> = {}) =>
    [key, ...Object.values(params)].join(' ')
  const chart = (labels: string[], datasets: any[]) => ({
    config: { type: 'line' },
    data: { labels, datasets }
  })

  it('reads out every value of a short chart', () => {
    expect(
      describeChart(chart(['Mon', 'Tue'], [{ label: 'Load', data: [40, { y: 55 }] }]), text)
    ).toBe('chart_line. Load: Mon 40, Tue 55.')
  })

  it('sums up a long chart and skips hidden series', () => {
    const days = Array.from({ length: 30 }, (_, i) => `Day ${i + 1}`)
    const data = days.map((_, i) => i * 10)
    expect(
      describeChart(
        chart(days, [
          { label: 'Fitness', data },
          { label: 'Hidden', data, hidden: true }
        ]),
        text
      )
    ).toBe('chart_line. chart_range Day 1 Day 30. Fitness: chart_series 290 0 290.')
  })

  it('says when there is no data', () => {
    expect(describeChart(chart([], []), text)).toBe('chart_line. chart_empty.')
  })

  it('has a name for every type of chart', () => {
    for (const type of [
      'bar',
      'bubble',
      'doughnut',
      'line',
      'pie',
      'polarArea',
      'radar',
      'scatter'
    ])
      expect(texts).toHaveProperty(`chart_${type}`)
  })

  it('describes a chart again only when its data changes', () => {
    const translate = vi.fn(text)
    const canvas = document.createElement('canvas')
    const fake: any = { ...chart(['Mon'], [{ label: 'Load', data: [40] }]), canvas }
    fake.isDatasetVisible = () => true
    const plugin = chartDescriptionPlugin(translate, () => 'en') as any
    plugin.afterUpdate(fake)
    plugin.afterUpdate(fake)
    expect(translate).toHaveBeenCalledTimes(1)
    fake.data.datasets[0].data = [50]
    plugin.afterUpdate(fake)
    expect(canvas.getAttribute('aria-label')).toBe('chart_line. Load: Mon 50.')
  })
})

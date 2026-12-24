// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { defineComponent } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import PerformanceScoreChart from '../../../../app/components/PerformanceScoreChart.vue'

vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))
vi.mock('vue-chartjs', () => ({
  Bar: defineComponent({ name: 'Bar', props: ['data', 'options'], template: '<canvas />' })
}))

describe('performance score chart colours (CW-444)', () => {
  it('draws every bar in one neutral hue, not the severity colours', async () => {
    const wrapper = await mountSuspended(PerformanceScoreChart, {
      props: { scores: { overall: 8, technical: 7, effort: 9, pacing: 4, execution: 10 } }
    })
    const color = wrapper.findComponent({ name: 'Bar' }).props('data').datasets[0]
      .backgroundColor as string

    expect(typeof color).toBe('string')
    const [r, g, b] = color.match(/\d+/g)!.map(Number) as [number, number, number]
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(20)
  })
})

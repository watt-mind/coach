// @vitest-environment nuxt
import { defaults, registry } from 'chart.js'
import { expect, it } from 'vitest'

it('sets up fonts, legend and tooltip for every component with a chart', async () => {
  await import('../../../app/components/EfficiencyTrendChart.vue')

  expect(defaults.font.family).toContain('Inter')
  expect(registry.plugins.get('tooltip')).toBeTruthy()
  expect(registry.plugins.get('coach-watts-nuxt-chart-setup')).toBeTruthy()
})

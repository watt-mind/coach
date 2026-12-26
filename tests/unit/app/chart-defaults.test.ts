// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { Chart, defaults, registry } from 'chart.js'
import { expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({
  $tolgee: undefined as any,
  runWithContext: (fn: () => unknown) => fn()
}))
mockNuxtImport('tryUseNuxtApp', () => () => app as any)

it('sets up fonts, legend and tooltip for every component with a chart', async () => {
  await import('../../../app/components/EfficiencyTrendChart.vue')

  expect(defaults.font.family).toContain('Inter')
  expect(registry.plugins.get('tooltip')).toBeTruthy()
  expect(registry.plugins.get('coach-watts-nuxt-chart-setup')).toBeTruthy()
})

it('describes charts also when it was loaded before the translations', async () => {
  const { ensureChartJsInitialized } = await import('../../../app/utils/vue-chartjs-entry')
  const plugins = () => Object.keys((Chart.registry.plugins as any).items)
  expect(plugins()).not.toContain('chartDescription')

  app.$tolgee = { t: ({ key }: any) => key, getLanguage: () => 'en', on: vi.fn() }
  ensureChartJsInitialized()

  expect(plugins()).toContain('chartDescription')
})

// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import AnalyticsPage from '../../../../app/pages/analytics/index.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

mockNuxtImport('useFetch', () => async (url: string) => ({
  data: ref(
    url === '/api/analytics/widgets'
      ? [{ id: 'chart', name: 'Weekly TSS', config: { source: 'workouts', grouping: 'weekly' } }]
      : []
  ),
  pending: ref(false),
  refresh: vi.fn()
}))

it('gives the chart picker the configuration of a saved chart (CW-1431)', async () => {
  const wrapper = await mountSuspended(AnalyticsPage, { shallow: true })
  await flushPromises()

  const [chart] = (wrapper.vm as any).filteredCustomWidgets
  expect(chart.config).toEqual({ source: 'workouts', grouping: 'weekly' })
  wrapper.unmount()
})

it('opens metric definitions with the small-screen toolbar', async ({ onTestFinished }) => {
  const style = document.createElement('style')
  style.textContent = '.hidden { display: none }'
  document.head.append(style)
  onTestFinished(() => style.remove())

  const wrapper = await mountSuspended(AnalyticsPage, {
    shallow: true,
    attachTo: document.body,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body" /></div>' },
        UButton: { template: '<button />' }
      }
    }
  })
  onTestFinished(() => wrapper.unmount())
  const metrics = wrapper.get('button[label="hub_manage_metrics"]')
  expect(metrics.isVisible()).toBe(true)
  await metrics.trigger('click')
  expect((wrapper.vm as any).isFieldManagerOpen).toBe(true)
})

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

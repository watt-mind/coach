// @vitest-environment nuxt
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { computed, ref, nextTick } from 'vue'
import Fitness from '../../../../app/pages/fitness/index.vue'
import { flushPromises } from '@vue/test-utils'
vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
mockNuxtImport('useFetch', () => () => ({ data: ref(null), pending: ref(false) }))
mockNuxtImport('useRecoveryContext', () => () => ({
  items: ref([]),
  activeToday: ref([]),
  refresh: vi.fn()
}))
const page = async () => {
  const requests: Array<(data: any[]) => void> = []
  vi.stubGlobal('$fetch', (url: string) =>
    url === '/api/wellness' ? new Promise((resolve) => requests.push(resolve)) : Promise.resolve([])
  )
  const wrapper = await mountSuspended(Fitness, { shallow: true })
  return { vm: wrapper.vm as any, requests }
}
it('compares descending HRV data with the oldest week', async () => {
  const { vm } = await page()
  const { endDate } = vm.getSelectedPeriodRange()
  vm.allWellness = Array.from({ length: 14 }, (_, i) => ({
    date: new Date(+endDate - i * 86400000).toISOString(),
    hrv: i < 7 ? 60 : 40
  }))
  expect(vm.hrvTrend).toBe(25)
})

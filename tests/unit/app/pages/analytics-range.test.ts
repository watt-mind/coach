// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Analytics from '~/pages/analytics/index.vue'
mockNuxtImport('useFetch', () => () => ({ data: ref([]), pending: ref(false), refresh: vi.fn() }))
vi.mock('@tolgee/vue', async (orig) => ({
  ...(await orig<any>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))
it('keeps the applied range when dismissing a draft or applying an incomplete range', async () => {
  const wrapper = await mountSuspended(Analytics, { shallow: true })
  const vm = wrapper.vm as any
  vm.datePickerOpen = true
  vm.activateCustomRange()
  vm.customStartDate = '2026-03-01'
  vm.customEndDate = '2026-03-31'
  vm.applyCustomRange()
  await wrapper.vm.$nextTick()
  const label = vm.dateRangeLabel
  const applied = vm.activeDateRange
  vm.datePickerOpen = true
  await wrapper.vm.$nextTick()
  vm.customStartDate = '2026-03-20'
  vm.datePickerOpen = false
  await wrapper.vm.$nextTick()
  expect(vm.dateRangeLabel).toBe(label)
  vm.customEndDate = ''
  vm.applyCustomRange()
  expect(vm.activeDateRange).toEqual(applied)
})

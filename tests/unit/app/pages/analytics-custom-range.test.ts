// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, expect, it, vi } from 'vitest'
import Browse from '../../../../app/pages/analytics/browse.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
// 07:00 on 10 March in Tokyo, still 9 March in UTC
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: (date: string) => date.slice(0, 10),
  getUserLocalDate: () => new Date('2026-03-10T00:00:00Z')
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

it("starts a custom range on the athlete's day", async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  const wrapper = await mountSuspended(Browse, { shallow: true })
  const vm = wrapper.vm as any

  vm.activateCustomRange()

  expect(vm.customStartDate).toBe('2026-02-09')
  expect(vm.customEndDate).toBe('2026-03-10')
  wrapper.unmount()
})

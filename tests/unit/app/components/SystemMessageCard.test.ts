// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import SystemMessageCard from '../../../../app/components/dashboard/SystemMessageCard.vue'

const notify = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: notify }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))
afterEach(() => vi.unstubAllGlobals())

it('keeps a notice available for retry when dismissal fails', async () => {
  const message = { id: 'notice', title: 'Changes' }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ message })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({})
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(SystemMessageCard, { shallow: true })
  await flushPromises()
  const vm = wrapper.vm as any
  expect(vm.message).toEqual(message)
  await vm.dismiss()
  expect(vm.message).toEqual(message)
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
  await vm.dismiss()
  expect(vm.message).toBeNull()
})

// @vitest-environment nuxt
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { computed, ref, type ComputedRef } from 'vue'
import AiUsageHistory from '../../../../app/components/settings/AiUsageHistory.vue'

const request = vi.hoisted(() => ({ query: null as any, error: null as any }))
vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
mockNuxtImport('useFetch', () => (_url: string, options: { query: ComputedRef }) => {
  request.query = options.query
  return {
    data: ref(undefined),
    status: ref('success'),
    error: ref(request.error),
    refresh: vi.fn()
  }
})

const mount = () => mountSuspended(AiUsageHistory, { props: { hideTitle: true } })

it('says that the history failed to load instead of calling it empty', async () => {
  request.error = new Error('offline')
  const text = (await mount()).text()

  expect(text).toContain('usage_history_error')
  expect(text).not.toContain('usage_history_empty')
})

it('asks the server to search and order, from the first page', async () => {
  vi.useFakeTimers()
  request.error = null
  const wrapper = await mount()
  const vm = wrapper.vm as any
  vm.goToPage(3)

  vm.sorting = [{ id: 'tokens', desc: true }]
  expect(request.query.value).toMatchObject({ page: 1, sortBy: 'tokens', sortDir: 'desc' })

  vm.goToPage(2)
  await wrapper.find('input').setValue('chat')
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
  expect(request.query.value).toMatchObject({ page: 1, search: 'chat' })
  vi.useRealTimers()
})

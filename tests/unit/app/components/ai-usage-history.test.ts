// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import AiUsageHistory from '../../../../app/components/settings/AiUsageHistory.vue'

vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const history = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  history.mockReset().mockResolvedValue({ items: [], pagination: { total: 0 } })
  vi.stubGlobal('$fetch', async (url: string, options: any) =>
    url === '/api/analytics/llm-usage/history' ? history(options.query) : null
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function mount() {
  const mounting = mountSuspended(AiUsageHistory, { props: { hideTitle: true } })
  await vi.advanceTimersByTimeAsync(300)
  return mounting
}

it('says that the history failed to load instead of calling it empty', async () => {
  history.mockRejectedValue(new Error('offline'))
  const wrapper = await mount()

  expect(wrapper.text()).toContain('usage_history_error')
  expect(wrapper.text()).not.toContain('usage_history_empty')
  wrapper.unmount()
})

it('opens without a slow history and does not call it empty before the answer', async () => {
  const answer = Promise.withResolvers<unknown>()
  history.mockReturnValue(answer.promise)
  const wrapper = await mount()
  expect(wrapper.text()).not.toContain('usage_history_empty')

  answer.resolve({ items: [], pagination: { total: 0 } })
  await flushPromises()
  expect(wrapper.text()).toContain('usage_history_empty')
  wrapper.unmount()
})

it('asks the server to search and order, from the first page and only once', async () => {
  const wrapper = await mount()
  const vm = wrapper.vm as any
  vm.goToPage(3)
  await flushPromises()
  history.mockClear()

  vm.sorting = [{ id: 'tokens', desc: true }]
  await flushPromises()
  expect(history.mock.calls).toEqual([
    [expect.objectContaining({ page: 1, sortBy: 'tokens', sortDir: 'desc' })]
  ])

  vm.goToPage(2)
  await flushPromises()
  history.mockClear()
  await wrapper.find('input').setValue('chat')
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
  expect(history.mock.calls).toEqual([[expect.objectContaining({ page: 1, search: 'chat' })]])
  wrapper.unmount()
})

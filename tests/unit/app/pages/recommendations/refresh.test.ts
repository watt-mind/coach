// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { ref, proxyRefs } from 'vue'
import Page from '../../../../../app/pages/recommendations/index.vue'

const { refresh, listen, add } = vi.hoisted(() => ({
  refresh: vi.fn(),
  listen: vi.fn(),
  add: vi.fn()
}))
mockNuxtImport('useUserRunsState', () => () => ({ onTaskCompleted: listen, onTaskFailed: vi.fn() }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useQuotaPaywall', () => () => ({ showQuotaPaywall: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add }))
mockNuxtImport('useServerMessage', () => () => ({ serverError: vi.fn() }))
mockNuxtImport('useFetch', () => () => ({
  data: ref([]),
  pending: ref(false),
  error: ref(null),
  refresh
}))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) })
}))

it('ends refresh and loads the saved advice when a retry finds its batch', async () => {
  const wrapper = await mountSuspended(Page, { shallow: true })
  const state = proxyRefs((wrapper as any).setupState) as any
  state.refreshingAdvice = true
  vi.useFakeTimers()
  try {
    await listen.mock.calls[0]![1]({
      output: { skipped: true, success: true, reason: 'ALREADY_SAVED' }
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.refreshingAdvice).toBe(false)
    expect(refresh).toHaveBeenCalledTimes(4)
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ color: 'success' }))
  } finally {
    vi.useRealTimers()
    wrapper.unmount()
  }
})

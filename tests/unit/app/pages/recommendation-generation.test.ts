// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { ref } from 'vue'
import Recommendations from '../../../../app/pages/recommendations/index.vue'
const tasks = vi.hoisted(() => ({
  onTaskCompleted: vi.fn(),
  onTaskFailed: vi.fn(),
  toast: vi.fn()
}))
mockNuxtImport('useUserRunsState', () => () => tasks)
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: tasks.toast }))
mockNuxtImport('useFetch', () => () => ({ data: ref([]), refresh: vi.fn() }))
it('ends refreshing advice on skips, unsuccessful output and cancelled jobs', async () => {
  const wrapper = await mountSuspended(Recommendations, { shallow: true })
  const state = (wrapper.vm as any).$?.setupState
  for (const output of [{ skipped: true }, { success: false }]) {
    state.refreshingAdvice = true
    await tasks.onTaskCompleted.mock.calls.at(-1)![1]({ output })
    expect(state.refreshingAdvice).toBe(false)
  }
  expect(tasks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ color: 'success' }))
  expect(tasks.onTaskFailed.mock.calls.at(-1)![2]?.statuses).toEqual(
    expect.arrayContaining(['TIMED_OUT', 'CANCELED'])
  )
})

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

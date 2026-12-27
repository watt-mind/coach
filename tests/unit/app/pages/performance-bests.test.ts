// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import BestsPage from '../../../../app/pages/performance/bests.vue'

const { failed, answer } = vi.hoisted(() => ({
  failed: vi.fn(),
  answer: { data: null as any, refresh: vi.fn() }
}))

mockNuxtImport('useUserRunsState', () => () => ({ onTaskCompleted: vi.fn(), onTaskFailed: failed }))
mockNuxtImport('useAsyncData', () => async () => ({
  data: answer.data,
  pending: ref(false),
  refresh: answer.refresh
}))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

it('asks again once it listens, and shows a rebuild that was cancelled as failed', async () => {
  answer.data = ref({ personalBests: [], personalBestsPending: true })
  const wrapper = await mountSuspended(BestsPage, { shallow: true })
  await flushPromises()

  expect(answer.refresh).toHaveBeenCalledTimes(1)
  const [task, onFailed, options] = failed.mock.calls[0]!
  expect(task).toBe('rebuild-personal-bests')
  expect(options.statuses).toEqual(expect.arrayContaining(['FAILED', 'CANCELED', 'TIMED_OUT']))

  onFailed()
  expect((wrapper.vm as any).backfillFailed).toBe(true)
  wrapper.unmount()
})

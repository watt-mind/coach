// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import TriggerMonitor from '../../../../app/components/dashboard/TriggerMonitor.vue'

const mocks = vi.hoisted(() => ({ toast: vi.fn(), cancelRun: vi.fn(), runs: [] as any[] }))
mockNuxtImport('useToast', () => () => ({ add: mocks.toast }))
mockNuxtImport('useUserRuns', () => () => ({
  runs: ref(mocks.runs),
  refresh: vi.fn(async () => {}),
  isLoading: ref(false),
  isConnected: ref(true),
  cancelRun: mocks.cancelRun
}))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const run = (id: string, status: string) => ({
  id,
  status,
  taskIdentifier: 'ingest-all',
  startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
})

it('shows long runs, offers Stop only where it works and says when it failed', async () => {
  mocks.runs = [run('redis:1', 'EXECUTING'), run('redis:2', 'QUEUED'), run('run_3', 'EXECUTING')]
  mocks.cancelRun.mockRejectedValue(new Error('409'))
  const wrapper = await mountSuspended(TriggerMonitor, {
    shallow: true,
    props: { modelValue: true }
  })
  const state = (wrapper.vm as any).$?.setupState

  expect(state.displayedRuns).toHaveLength(3)
  expect(mocks.runs.map(state.canStop)).toEqual([false, true, true])
  await state.stopRun('redis:2')
  expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
})

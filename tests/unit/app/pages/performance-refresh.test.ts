// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Page from '../../../../app/pages/performance/index.vue'

const { completed } = vi.hoisted(() => ({ completed: new Map<string, () => unknown>() }))

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useUserStore', () => () => ({ user: { dashboardSettings: {} }, usesPower: true }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (id: string, callback: () => unknown) => completed.set(id, callback),
  onTaskFailed: vi.fn()
}))

it('loads the trends once after several analyses ended', async () => {
  const request = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', request)
  await mountSuspended(Page, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="header" /><slot name="body" /></div>' }
      }
    }
  })
  await flushPromises()
  request.mockClear()
  vi.useFakeTimers()
  try {
    completed.get('analyze-workout')!()
    completed.get('analyze-workout')!()
    completed.get('analyze-nutrition')!()
    await vi.advanceTimersByTimeAsync(2000)
    expect(request.mock.calls.map(([url]) => url).sort()).toEqual([
      '/api/scores/nutrition-trends',
      '/api/scores/workout-trends'
    ])
  } finally {
    vi.useRealTimers()
  }
})

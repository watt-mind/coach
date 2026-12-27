// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useReportStore } from '../../../../app/stores/reports'

const { completed } = vi.hoisted(() => ({ completed: new Map<string, () => unknown>() }))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (id: string, callback: () => unknown) => completed.set(id, callback),
  onTaskFailed: vi.fn()
}))

it('loads the loaded list again when an athlete profile is ready', async () => {
  const request = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', request)
  setActivePinia(createPinia())
  const store = useReportStore()

  await completed.get('generate-athlete-profile')!()
  expect(request).not.toHaveBeenCalled()

  await store.fetchReports()
  request.mockResolvedValue([{ id: 'profile', status: 'COMPLETED' }])
  await completed.get('generate-athlete-profile')!()
  expect(store.reports).toEqual([{ id: 'profile', status: 'COMPLETED' }])
})

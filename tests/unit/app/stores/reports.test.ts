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

it('drops a next page of a list that was loaded again meanwhile', async () => {
  const list = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: String(from + i) }))
  let answerNextPage!: (data: unknown) => void
  const request = vi.fn().mockResolvedValue(list(0, 21))
  vi.stubGlobal('$fetch', request)
  setActivePinia(createPinia())
  const store = useReportStore()
  await store.fetchReports()

  request.mockReturnValueOnce(new Promise((resolve) => (answerNextPage = resolve)))
  const append = store.fetchReports(true)
  await store.fetchReports()
  answerNextPage(list(20, 21))
  await append

  expect(store.reports).toHaveLength(20)
  expect(store.nextOffset).toBe(20)
  expect(store.loadingMore).toBe(false)
})

// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useRecommendationStore } from '../../../../app/stores/recommendations'
import { useReportStore } from '../../../../app/stores/reports'

const tasks = vi.hoisted(() => ({
  completed: new Map<string, (run: any) => Promise<void>>(),
  failed: new Map<string, { handler: () => Promise<void>; options?: { statuses: string[] } }>(),
  toast: undefined as ((entry: unknown) => void) | undefined
}))

mockNuxtImport('useToast', () => () => ({
  toasts: { value: [] },
  add: (entry: unknown) => tasks.toast?.(entry)
}))
mockNuxtImport('useAppTranslate', () => () => ({ t: (key: string) => key }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (task: string, handler: any) => tasks.completed.set(task, handler),
  onTaskFailed: (task: string, handler: () => Promise<void>, options?: { statuses: string[] }) => {
    tasks.failed.set(task, { handler, options })
  }
}))

describe('useRecommendationStore Pinia Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.stubGlobal('$fetch', vi.fn())
  })

  it('discards late results for another athlete on the same day', async () => {
    const store = useRecommendationStore()
    store.startDay('2026-04-04', 'a')
    store.setTodayWorkouts([{ id: 'a' }])
    store.todayRecommendation = { id: 'a' }
    let finish!: (rows: unknown[]) => void
    vi.stubGlobal(
      '$fetch',
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const pending = store.fetchTodayWorkout()
    store.startDay('2026-04-04', 'b')
    finish([{ id: 'late' }])
    await pending
    expect(store.todayWorkouts).toEqual([])
    expect(store.todayRecommendation).toBeNull()
    expect(store.loadingWorkout).toBe(false)
  })
  it('reloads advice and sessions on an acceptance conflict', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce({ statusCode: 409 })
      .mockResolvedValueOnce({ id: 'new' })
      .mockResolvedValueOnce([])
    vi.stubGlobal('$fetch', fetch)
    const store = useRecommendationStore()
    await store.acceptRecommendation('old')
    expect(store.todayRecommendation.id).toBe('new')
    expect(store.workoutsLoaded).toBe(true)
  })
  it('initializes with default empty recommendation state', () => {
    const store = useRecommendationStore()
    expect(store.todayRecommendation).toBeNull()
    expect(store.todayWorkouts).toEqual([])
    expect(store.loading).toBe(false)
    expect(store.generating).toBe(false)
  })

  it('fetches today recommendation successfully', async () => {
    const mockRec = { id: 'rec-1', status: 'PROPOSED', recommendation: 'Rest day' }
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(mockRec))

    const store = useRecommendationStore()
    await store.fetchTodayRecommendation()

    expect(store.todayRecommendation).toEqual(mockRec)
    expect(store.loading).toBe(false)
  })

  it('stops waiting and refetches when a recommendation run ends without a result', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ id: 'rec-1', status: 'FAILED' })
    vi.stubGlobal('$fetch', fetchMock)
    tasks.toast = vi.fn()
    const store = useRecommendationStore()
    store.generating = true
    const failed = tasks.failed.get('recommend-today-activity')!

    await failed.handler()

    expect(failed.options?.statuses).toEqual(expect.arrayContaining(['TIMED_OUT', 'CANCELED']))
    expect(store.generating).toBe(false)
    expect(store.todayRecommendation).toMatchObject({ status: 'FAILED' })
    expect(tasks.toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
  })

  it('stops waiting when a workout generation is cancelled or times out', async () => {
    tasks.toast = vi.fn()
    const store = useRecommendationStore()
    store.generatingAdHoc = true
    const failed = tasks.failed.get('generate-ad-hoc-workout')!

    await (failed.handler as (run: unknown) => unknown)({})

    expect(failed.options?.statuses).toEqual(expect.arrayContaining(['TIMED_OUT', 'CANCELED']))
    expect(store.generatingAdHoc).toBe(false)
  })

  it('says so when the steps of an accepted workout could not be created (CW-1327)', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ success: true, structureGeneration: 'failed' })
    )
    tasks.toast = vi.fn()

    await useRecommendationStore().acceptRecommendation('rec-1')

    expect(tasks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        color: 'warning',
        description: 'store_plan_updated_no_steps_desc'
      })
    )
  })

  it('fetches today workouts successfully and sorts by time', async () => {
    const mockWorkouts = [
      { id: 'w2', startTime: '14:00', title: 'Afternoon Run' },
      { id: 'w1', startTime: '08:00', title: 'Morning Ride' }
    ]
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(mockWorkouts))

    const store = useRecommendationStore()
    await store.fetchTodayWorkout()

    expect(store.todayWorkouts.length).toBe(2)
    expect(store.todayWorkouts[0].id).toBe('w1')
    expect(store.todayWorkouts[1].id).toBe('w2')
  })

  it('keeps the loaded workouts and marks the failure when a reload fails (CW-1343)', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce([{ id: 'w1', startTime: '08:00' }])
    fetchMock.mockRejectedValueOnce(new Error('down'))
    fetchMock.mockResolvedValueOnce([])
    vi.stubGlobal('$fetch', fetchMock)
    const store = useRecommendationStore()

    await store.fetchTodayWorkout()
    await store.fetchTodayWorkout()

    expect(store.todayWorkouts).toHaveLength(1)
    expect(store.workoutsFailed).toBe(true)

    await store.fetchTodayWorkout()

    expect(store.workoutsFailed).toBe(false)
  })
})

describe('generation outcomes', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    tasks.toast = vi.fn()
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  })
  it.each([{ success: false }, { success: true, skipped: true }])(
    'does not announce success for %j',
    async (output) => {
      const store = useRecommendationStore()
      const reports = useReportStore()
      store.generating = true
      store.generatingAdHoc = true
      reports.generating = true
      for (const task of [
        'recommend-today-activity',
        'generate-ad-hoc-workout',
        'generate-report'
      ]) {
        await tasks.completed.get(task)!({ output })
        expect(tasks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ color: 'success' }))
        expect(tasks.failed.get(task)?.options?.statuses).toEqual(
          expect.arrayContaining(['CANCELED', 'TIMED_OUT'])
        )
      }
      expect(store.generating).toBe(false)
      expect(reports.generating).toBe(false)
      expect(store.generatingAdHoc).toBe(false)
    }
  )
  it('skips overlapping reports and advances by the number of rows fetched', async () => {
    const reports = useReportStore()
    const rows = Array.from({ length: 40 }, (_, id) => ({ id: String(id) }))
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(rows.slice(0, 21))
      .mockResolvedValueOnce(rows.slice(19, 40))
      .mockResolvedValueOnce(rows.slice(39))
    vi.stubGlobal('$fetch', fetchPage)
    await reports.fetchReports()
    await reports.fetchReports(true)
    expect(reports.reports).toEqual(rows.slice(0, 39))
    await reports.fetchReports(true)
    expect(fetchPage).toHaveBeenLastCalledWith('/api/reports', { query: { limit: 21, offset: 40 } })
    expect(reports.reports).toEqual(rows)
    expect(reports.hasMore).toBe(false)
  })
  it('loads older summaries without losing the first page', async () => {
    const reports = useReportStore()
    const rows = Array.from({ length: 21 }, (_, id) => ({ id }))
    const fetchPage = vi.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce(rows.slice(20))
    vi.stubGlobal('$fetch', fetchPage)
    await reports.fetchReports()
    expect(reports.reports).toHaveLength(20)
    expect(reports.hasMore).toBe(true)
    await reports.fetchReports(true)
    expect(reports.reports).toEqual(rows)
    expect(reports.hasMore).toBe(false)
    expect(fetchPage).toHaveBeenLastCalledWith('/api/reports', { query: { limit: 21, offset: 20 } })
  })

  it('asks for no new advice after a workout run whose result is no longer stored', async () => {
    const fetch = vi.fn().mockResolvedValue([])
    vi.stubGlobal('$fetch', fetch)
    const toast = vi.fn()
    tasks.toast = toast
    const store = useRecommendationStore()
    store.generatingAdHoc = true
    await tasks.completed.get('generate-ad-hoc-workout')!({ id: 'run-1', output: null })
    expect(store.generatingAdHoc).toBe(false)
    expect(fetch.mock.calls).toEqual([['/api/workouts/planned/today']])
    expect(toast).not.toHaveBeenCalled()
  })

  it('names the run of a follow-up and stops waiting when another tab asked first', async () => {
    const fetch = vi.fn(async (url: string, options?: { method?: string }) => {
      if (url === '/api/recommendations/today' && options?.method === 'POST') {
        return { duplicate: true }
      }
      return url.includes('planned') ? [] : null
    })
    vi.stubGlobal('$fetch', fetch)
    tasks.toast = vi.fn()
    const store = useRecommendationStore()
    await tasks.completed.get('generate-ad-hoc-workout')!({ id: 'run-1', output: {} })
    await vi.waitFor(() => expect(store.generating).toBe(false))
    expect(fetch).toHaveBeenCalledWith('/api/recommendations/today', {
      method: 'POST',
      body: { userFeedback: undefined, followUpOf: 'run-1' }
    })
  })

  it('repeats an ad hoc request under the same id until its run has ended', async () => {
    const store = useRecommendationStore()
    const fetch = vi.fn().mockRejectedValue(new Error('lost'))
    vi.stubGlobal('$fetch', fetch)
    const params = { type: 'Ride', durationMinutes: 45 }
    await store.generateAdHocWorkout(params)
    await store.generateAdHocWorkout(params)
    await tasks.failed.get('generate-ad-hoc-workout')!.handler()
    await store.generateAdHocWorkout(params)

    const [first, again, later] = fetch.mock.calls.map((call) => call[1].body.requestId)
    expect(first).toBeTruthy()
    expect(again).toBe(first)
    expect(later).not.toBe(first)
  })

  it('says whether the server took the instructions', async () => {
    const store = useRecommendationStore()
    vi.stubGlobal('$fetch', vi.fn().mockRejectedValueOnce(new Error('offline')))
    expect(await store.generateTodayRecommendation('Sore calf')).toBe(false)
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ success: true }))
    expect(await store.generateTodayRecommendation('Sore calf')).toBe(true)
  })
})

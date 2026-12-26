// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useRecommendationStore } from '../../../../app/stores/recommendations'

const tasks = vi.hoisted(() => ({
  failed: new Map<string, { handler: () => Promise<void>; options?: { statuses: string[] } }>(),
  toast: undefined as ((entry: unknown) => void) | undefined
}))

mockNuxtImport('useToast', () => () => ({ add: (entry: unknown) => tasks.toast?.(entry) }))
mockNuxtImport('useAppTranslate', () => () => ({ t: (key: string) => key }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: vi.fn(),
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

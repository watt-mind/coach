// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Page from '../../../../app/pages/workouts/index.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const workout = (id: string, type: string, date: string) => ({ id, type, date, title: id })

describe('activity list filters', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock
      .mockReset()
      .mockImplementation(async (url: string) =>
        url === '/api/workouts'
          ? [
              workout('road', 'Ride', '2026-07-20T10:00:00Z'),
              workout('indoor', 'VirtualRide', '2026-07-19T10:00:00Z'),
              workout('gym', 'WeightTraining', '2005-01-01T10:00:00Z')
            ]
          : []
      )
    vi.stubGlobal('$fetch', fetchMock)
  })

  const mount = async () => {
    const wrapper = await mountSuspended(Page, { shallow: true })
    await flushPromises()
    return wrapper.vm as any
  }
  const ids = (rows: any[]) => rows.map((row) => row.id)

  it('keeps the complete compact history in order across large pages', async () => {
    const history = Array.from({ length: 6002 }, (_, index) =>
      workout(String(index), 'Ride', '2025-01-01T10:00:00Z')
    )
    const pages: number[] = []
    fetchMock.mockImplementation(async (url: string, options: any) => {
      if (url !== '/api/workouts') return []
      const { offset, limit, compact } = options.query
      expect(compact).toBe(true)
      pages.push(offset)
      return history.slice(offset, offset + limit)
    })

    const vm = await mount()
    vm.selectedPeriod = 3650
    expect(pages).toEqual([0, 5999])
    expect(ids(vm.allWorkouts)).toEqual(ids(history))
    expect(vm.totalWorkouts).toBe(history.length)
  })

  it('uses each local day once across periods and both load charts', async () => {
    const vm = await mount()
    const date = vi.fn(() => '2025-01-02T10:00:00Z')
    vm.allWorkouts = Array.from({ length: 100 }, (_, id) => ({
      id,
      get date() {
        return date()
      }
    }))
    vm.selectedPeriod = 3650
    expect(vm.workoutsInCurrentPeriod).toHaveLength(100)
    expect(vm.workoutsInPreviousPeriod).toHaveLength(0)
    expect(vm.dailyLoadSeries.values).toHaveLength(30)
    expect(vm.weeklyHistory).toHaveLength(11)
    expect(date).toHaveBeenCalledTimes(100)
  })

  it('scans recorded sports once when building the filter choices', async () => {
    const vm = await mount()
    const type = vi.fn(() => 'Ride')
    vm.allWorkouts = Array.from({ length: 100 }, (_, id) => ({
      id,
      get type() {
        return type()
      }
    }))
    expect(vm.activityTypeOptions.map((option: any) => option.value)).toContain('Ride')
    expect(type).toHaveBeenCalledTimes(100)
  })

  it('takes a sport with its variants, and everything else as Other', async () => {
    const vm = await mount()

    vm.filterType = 'Ride'
    expect(ids(vm.filteredWorkouts)).toEqual(['road', 'indoor'])
    vm.filterType = 'Other'
    expect(ids(vm.filteredWorkouts)).toEqual(['gym'])
  })

  it('reaches the first activity with All time', async () => {
    const vm = await mount()

    vm.selectedPeriod = 3650

    expect(vm.workoutsInCurrentPeriod).toHaveLength(3)
    expect(vm.workoutsInPreviousPeriod).toHaveLength(0)
  })

  it('moves its periods on after midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-20T12:00:00Z'))
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/workouts' ? [workout('new', 'Ride', '2026-07-21T12:00:00Z')] : []
    )
    const vm = await mount()
    vm.selectedPeriod = 30
    expect(vm.totalWorkouts).toBe(0)

    const trendRequests = () =>
      fetchMock.mock.calls.filter(([url]) => url === '/api/scores/workout-trends').length
    const before = trendRequests()

    vi.setSystemTime(new Date('2026-07-21T13:00:00Z'))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()

    expect(vm.totalWorkouts).toBe(1)
    // The scoreboard comes from the server, which has to be asked again.
    expect(trendRequests()).toBeGreaterThan(before)
    vi.useRealTimers()
  })

  it('compares short workouts by their real length (CW-1428)', async () => {
    const day = (ago: number) => new Date(Date.now() - ago * 86400000).toISOString()
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/workouts'
        ? [
            { ...workout('now', 'Ride', day(2)), durationSec: 20 * 60 },
            { ...workout('before', 'Ride', day(40)), durationSec: 40 * 60 }
          ]
        : []
    )
    const vm = await mount()
    vm.selectedPeriod = 30

    expect(vm.summaryTrends.totalHours.previous / vm.totalHours).toBeCloseTo(2)
    expect(vm.summaryComparisons.totalHours).toMatchObject({
      currentLabel: '0.33 h',
      previousLabel: '0.67 h',
      percentDeltaLabel: 'index_percent_vs_previous'
    })
  })

  it('loads the score trends again after an activity is logged', async () => {
    const vm = await mount()
    const trendRequests = () =>
      fetchMock.mock.calls.filter(([url]) => url === '/api/scores/workout-trends').length
    const before = trendRequests()

    await vm.refreshAfterLogging()

    expect(trendRequests()).toBe(before + 1)
  })

  it('keeps the chosen sport among the choices when no tagged activity has it', async () => {
    const vm = await mount()
    vm.filterType = 'WeightTraining'
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/workouts' ? [workout('road', 'Ride', '2026-07-20T10:00:00Z')] : []
    )
    vm.selectedWorkoutTags = ['race']
    await flushPromises()

    expect(vm.filteredWorkouts).toEqual([])
    const sports = () => vm.activityTypeOptions.map(({ value }: any) => value)
    expect(sports()).toContain('WeightTraining')
    vm.filterType = undefined
    expect(sports()).not.toContain('WeightTraining')
  })

  it('analyzes only the filtered activities', async () => {
    const vm = await mount()
    const sentBody = () =>
      fetchMock.mock.calls.findLast(([url]) => url === '/api/workouts/analyze-all')![1].body

    await vm.analyzeAllWorkouts()
    expect(sentBody()).toBeUndefined()
    vm.filterType = 'Ride'
    await vm.analyzeAllWorkouts()
    expect(sentBody()).toEqual({ workoutIds: ['road', 'indoor'] })
  })

  it('starts no second batch from the menu while one is running', async () => {
    const vm = await mount()
    const action = () =>
      vm.workoutsOverflowItems[0].find(({ label }: any) => label === 'index_analyze_last_10')
    expect(action().disabled).toBe(false)

    fetchMock.mockImplementation(() => new Promise(() => {}))
    void vm.analyzeAllWorkouts()
    expect(action().disabled).toBe(true)
  })

  it('goes back to the last page when the filtered activities become fewer', async () => {
    let rides = Array.from({ length: 41 }, (_, i) => workout(`r${i}`, 'Ride', '2026-07-20T10:00Z'))
    fetchMock.mockImplementation(async (url: string) => (url === '/api/workouts' ? rides : []))
    const vm = await mount()
    vm.currentPage = 3
    rides = rides.slice(1)
    await vm.fetchWorkouts()
    await flushPromises()

    expect(vm.currentPage).toBe(2)
    expect(vm.paginatedWorkouts).toHaveLength(20)
  })

  it('drops the rows of the old tags when the new ones cannot be loaded', async () => {
    const vm = await mount()
    expect(vm.allWorkouts).toHaveLength(3)

    fetchMock.mockRejectedValue(new Error('offline'))
    vm.selectedWorkoutTags = ['race']
    await flushPromises()

    expect(vm.allWorkouts).toEqual([])
  })
})

describe('AI analysis filter', () => {
  it('keeps a workout without quota apart from one not started', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) =>
        url === '/api/workouts'
          ? [
              workout('new', 'Ride', '2026-07-20T10:00:00Z'),
              {
                ...workout('quota', 'Ride', '2026-07-19T10:00:00Z'),
                aiAnalysisStatus: 'QUOTA_EXCEEDED'
              }
            ]
          : []
      )
    )
    const wrapper = await mountSuspended(Page, { shallow: true })
    await flushPromises()
    const vm = wrapper.vm as any

    vm.filterAnalysis = 'NOT_STARTED'
    expect(vm.filteredWorkouts.map((row: any) => row.id)).toEqual(['new'])
    vm.filterAnalysis = 'QUOTA_EXCEEDED'
    expect(vm.filteredWorkouts.map((row: any) => row.id)).toEqual(['quota'])
    expect(vm.analysisStatusOptions.map((option: any) => option.value)).toContain('QUOTA_EXCEEDED')
  })
})

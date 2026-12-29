// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ActivitiesPage from '../../../../app/pages/activities.vue'
import CoachingCalendarPage from '../../../../app/pages/coaching/calendar.vue'
import NutritionHistoryPage from '../../../../app/pages/nutrition/history.vue'
import PerformancePage from '../../../../app/pages/performance/index.vue'
import PastPlans from '../../../../app/components/plans/library/PastPlans.vue'
import PlanPage from '../../../../app/pages/plan.vue'
import PlanLibraryPage from '../../../../app/pages/library/plans/index.vue'
import WorkoutPage from '../../../../app/pages/workouts/[id]/index.vue'

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const translate = (key: string) => key
    return { t: computed(() => translate) }
  },
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

/** A request whose answer the test hands out later. */
function deferred() {
  let resolve!: (value: unknown) => void
  const promise = new Promise((done) => (resolve = done))
  return { promise, resolve }
}

const mount = async (page: any, route = '/') => {
  const wrapper = await mountSuspended(page, {
    shallow: true,
    route,
    global: { stubs: { PlanDashboard: true } }
  })
  await flushPromises()
  return wrapper.vm as any
}

// Pages share fetched data by key, so none may stay mounted for the next test
enableAutoUnmount(afterEach)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('quick view on the calendar (CW-1343)', () => {
  it('opens the workout clicked last, however late an earlier one answers', async () => {
    const answers: Record<string, ReturnType<typeof deferred>> = { a: deferred(), b: deferred() }
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) => answers[url.split('/').pop()!]?.promise ?? Promise.resolve([]))
    )
    const page = await mount(ActivitiesPage)

    void page.openActivity({ id: 'a', source: 'completed' })
    void page.openActivity({ id: 'b', source: 'completed' })
    answers.b!.resolve({ id: 'b' })
    await flushPromises()
    answers.a!.resolve({ id: 'a' })
    await flushPromises()

    expect(page.selectedWorkout.id).toBe('b')
  })
})

describe('coaching calendar (CW-1343)', () => {
  it('reloads the athlete whose workout changed, not the one opened since', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(url.includes('/planned-workouts/') ? { id: url.split('/').pop() } : [])
    )
    vi.stubGlobal('$fetch', fetchMock)
    const page = await mount(CoachingCalendarPage)
    page.primaryAthleteId = 'athlete-1'
    await flushPromises()
    await page.onActivityClick('athlete-1', { id: 'a', source: 'planned' })
    await page.onActivityClick('athlete-2', { id: 'b', source: 'planned' })
    fetchMock.mockClear()

    page.handlePlannedWorkoutDeleted('a')
    await flushPromises()

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/coaching/athletes/athlete-1/calendar'
    ])
    expect(page.showPlannedWorkoutModal).toBe(true)
  })
})

describe('recommendations on the nutrition history (CW-1343)', () => {
  it('drops the ones of a period that is no longer chosen', async () => {
    const answer = deferred()
    const fetchMock = vi.fn((url: string, _options?: any) =>
      url === '/api/scores/explanation' ? answer.promise : Promise.resolve([])
    )
    vi.stubGlobal('$fetch', fetchMock)
    const page = await mount(NutritionHistoryPage)
    page.selectedPeriod = 30
    void page.fetchAllRecommendations()
    page.selectedPeriod = 'YTD'
    await page.fetchAllRecommendations()

    answer.resolve({ cached: true, analysis: { recommendations: [{ title: 'Eat more' }] } })
    await flushPromises()

    expect(page.allRecommendations).toEqual([])
    expect(fetchMock.mock.calls.filter(([, o]) => o?.query?.period === 'YTD')).toEqual([])
  })
})

describe('score explanations on the performance page (CW-1343)', () => {
  const openPage = async (fetchMock: any) => {
    vi.stubGlobal('$fetch', fetchMock)
    const page = await mount(PerformancePage)
    page.workoutData = { summary: { avgEffort: 7, avgPacing: 9 } }
    page.period = 30
    return page
  }
  const explanationCalls = (fetchMock: any) =>
    fetchMock.mock.calls.filter(([url]: [string]) => url === '/api/scores/explanation')

  it('keeps the score opened last when an earlier one answers late', async () => {
    const answers: Record<string, ReturnType<typeof deferred>> = {
      effort: deferred(),
      pacing: deferred()
    }
    const page = await openPage(
      vi.fn((url: string, options?: any) =>
        url === '/api/scores/explanation'
          ? answers[options.query.metric]!.promise
          : Promise.resolve([])
      )
    )

    void page.openWorkoutModal('workout_effort_full', 7)
    void page.openWorkoutModal('workout_pacing_full', 9)
    answers.pacing!.resolve({ cached: true, analysis: { of: 'pacing' } })
    await flushPromises()
    answers.effort!.resolve({ cached: true, analysis: { of: 'effort' } })
    await flushPromises()

    expect(page.modalData.analysisData).toEqual({ of: 'pacing' })
    expect(page.loadingExplanation).toBe(false)
  })

  it('asks only for the selections the generator writes', async () => {
    const fetchMock = vi.fn(() => Promise.resolve([]))
    const page = await openPage(fetchMock)

    page.scope = 'Run'
    await page.openWorkoutModal('workout_effort_full', 7)
    page.scope = 'all'
    page.period = 'YTD'
    await page.openWorkoutModal('workout_effort_full', 7)

    expect(explanationCalls(fetchMock)).toHaveLength(0)
    expect(page.modalData.explanation).toBe('insights_unavailable_selection')
  })
})

describe('saving tags on a completed workout (CW-1343)', () => {
  it('keeps the streams that are loaded', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn((_url: string, options?: any) =>
        Promise.resolve(
          options?.method === 'PATCH'
            ? { success: true, workout: { id: 'w1', tags: ['hills'] } }
            : { id: 'w1', tags: [], streams: { latlng: [[1, 2]] } }
        )
      )
    )
    const page = await mount(WorkoutPage, '/workouts/w1')
    page.localTagDraft = ['hills']

    await page.saveLocalTags()

    expect(page.workout.tags).toEqual(['hills'])
    expect(page.workout.streams).toEqual({ latlng: [[1, 2]] })
  })

  it('sends what was added and removed, so that tags from another tab stay', async () => {
    const fetch = vi.fn((url: string, options?: any) =>
      Promise.resolve(
        options?.method === 'PATCH'
          ? { success: true, workout: { id: 'w1', tags: ['hills', 'rain'] } }
          : /\/api\/workouts\/[^/]+$/.test(url)
            ? { id: 'w1', title: 'Ride', type: 'Ride', tags: ['long'], streams: {} }
            : []
      )
    )
    vi.stubGlobal('$fetch', fetch)
    const page = await mount(WorkoutPage, '/workouts/w1')
    page.localTagDraft = ['hills']

    await page.saveLocalTags()

    const patch = fetch.mock.calls.find(([, options]) => options?.method === 'PATCH')
    expect(patch![1].body).toEqual({ addTags: ['hills'], removeTags: ['long'] })
  })

  it('keeps a tag typed while saving or loading again (CW-1344)', async () => {
    const answer = deferred()
    const loaded = () => ({ id: 'w1', title: 'Ride', type: 'Ride', tags: [], streams: {} })
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string, options?: any) => {
        if (options?.method === 'PATCH') return answer.promise
        return Promise.resolve(/\/api\/workouts\/[^/]+$/.test(url) ? loaded() : [])
      })
    )
    const page = await mount(WorkoutPage, '/workouts/w1')

    page.localTagDraft = ['race']
    const saving = page.saveLocalTags()
    page.localTagDraft = ['race', 'hot']
    answer.resolve({ success: true, workout: { id: 'w1', tags: ['race'] } })
    await saving
    await flushPromises()
    expect(page.workout.tags).toEqual(['race'])
    expect(page.localTagDraft).toEqual(['race', 'hot'])

    await page.fetchWorkout()
    await flushPromises()
    expect(page.localTagDraft).toEqual(['race', 'hot'])
  })
})

const withBody = {
  UDashboardPanel: { template: '<div><slot name="body" /></div>' }
}

const render = async (page: any) => {
  clearNuxtData()
  const wrapper = await mountSuspended(page, { global: { stubs: withBody } })
  await flushPromises()
  return wrapper
}

describe('plan pages that cannot load (CW-1343)', () => {
  it('does not offer to create a plan when the active one failed to load', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn(() => Promise.reject(new Error('down')))
    )

    const wrapper = await render(PlanPage)

    await vi.waitFor(() => expect(wrapper.text()).toContain('page_load_failed'))
    expect(wrapper.text()).not.toContain('page_empty_title')
    expect(wrapper.text()).toContain('retry')
  })

  it('keeps the loaded plan when a reload fails', async () => {
    let down = false
    vi.stubGlobal(
      '$fetch',
      vi.fn(() =>
        down ? Promise.reject(new Error('down')) : Promise.resolve({ plan: { id: 'p1' } })
      )
    )
    clearNuxtData()
    // Only the page is under test, not the dashboard of the plan
    const page = await mount(PlanPage)
    await vi.waitFor(() => expect(page.activePlan?.id).toBe('p1'))

    down = true
    page.fetchActivePlan()

    await vi.waitFor(() => expect(page.status).toBe('error'))
    expect(page.activePlan?.id).toBe('p1')
  })

  it('does not show an empty library, and keeps the list loaded before', async () => {
    let down = true
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) => {
        if (url !== '/api/library/plans') return Promise.resolve({})
        return down
          ? Promise.reject(new Error('down'))
          : Promise.resolve([{ id: 'p1', name: 'Base block' }])
      })
    )

    const wrapper = await render(PlanLibraryPage)
    await vi.waitFor(() => expect(wrapper.text()).toContain('plans_load_failed'))
    expect(wrapper.text()).not.toContain('plans_empty_title')

    down = false
    await (wrapper.vm as any).refresh()
    await flushPromises()
    down = true
    await (wrapper.vm as any).refresh()
    await flushPromises()

    expect(wrapper.text()).toContain('plans_load_failed')
    expect(wrapper.text()).toContain('Base block')
  })

  it('takes a plan out of Favorites once its star is removed', async () => {
    const plan = { id: 'p1', name: 'Base block', isFavorite: true }
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) =>
        Promise.resolve(url === '/api/library/plans' ? [{ ...plan }] : { success: true })
      )
    )
    clearNuxtData()
    const page = await mount(PlanLibraryPage, '/?view=favorites')
    await vi.waitFor(() => expect(page.filteredPlans).toHaveLength(1))

    await page.toggleFavorite(page.filteredPlans[0])

    expect(page.filteredPlans).toEqual([])
  })

  it('shows both libraries in full, whatever folder was stored for one of them', async () => {
    localStorage.setItem('library-source:plan-library', 'all')
    localStorage.setItem('training-plan-folders:scope:plan-library', 'f1')
    const folder = { id: 'f1', parentId: null, name: 'Base', children: [] }
    const fetchMock = vi.fn((url: string, _options?: any) =>
      Promise.resolve(url === '/api/library/plan-folders' ? { tree: [folder], flat: [folder] } : [])
    )
    vi.stubGlobal('$fetch', fetchMock)
    clearNuxtData()
    const coaching = useCoachingStore()
    coaching.actingAsUserId = 'athlete-1'
    try {
      await mount(PlanLibraryPage)
      const lists = fetchMock.mock.calls.filter(([url]) => url === '/api/library/plans')
      expect(lists.at(-1)?.[1].query).toMatchObject({ scope: 'all', folderId: undefined })
    } finally {
      localStorage.clear()
      coaching.actingAsUserId = null
    }
  })

  it('keeps the past plan opened last, whatever answers later', async () => {
    const first = deferred()
    let fail!: (error: unknown) => void
    const second = new Promise((_resolve, reject) => (fail = reject))
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) => {
        if (url === '/api/plans/a') return first.promise
        if (url === '/api/plans/c') return second
        return Promise.resolve(url === '/api/plans/b' ? { id: 'b' } : [])
      })
    )
    clearNuxtData()
    const page = await mount(PastPlans)

    void page.viewPlan('a')
    void page.viewPlan('c')
    await page.viewPlan('b')
    first.resolve({ id: 'a' })
    fail(new Error('down'))
    await flushPromises()

    expect(page.detail).toEqual({ id: 'b' })
    expect(page.isDetailOpen).toBe(true)
    expect(page.loadingDetail).toBe(false)
  })

  it('sends one favorite change at a time', async () => {
    const answer = deferred()
    const fetchMock = vi.fn((url: string) =>
      url === '/api/library/plans/favorite' ? answer.promise : Promise.resolve({})
    )
    vi.stubGlobal('$fetch', fetchMock)
    clearNuxtData()
    const page = await mount(PlanLibraryPage)
    const plan = { id: 'p1', isFavorite: false }

    void page.toggleFavorite(plan)
    void page.toggleFavorite(plan)

    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/favorite'))).toHaveLength(1)
    answer.resolve({ success: true })
    await flushPromises()
    expect(plan.isFavorite).toBe(true)
  })
})

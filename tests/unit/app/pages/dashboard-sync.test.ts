// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { defineComponent, nextTick, ref, type Component } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import NutritionFuelingCard from '../../../../app/components/dashboard/NutritionFuelingCard.vue'
import { PAGE_GRACE_MS } from '../../../../app/composables/usePageLoad'
import { MIDNIGHT_SPREAD_MS } from '../../../../app/composables/useZonedDay'
import DashboardPage from '../../../../app/pages/dashboard.vue'
import { useIntegrationStore } from '../../../../app/stores/integrations'
import { useUserStore } from '../../../../app/stores/user'
import { useRecommendationStore } from '../../../../app/stores/recommendations'

enableAutoUnmount(afterEach)

// `t` from @tolgee/vue is used both as a plain function in templates
// (`t('key')`) and as `t.value('key')` inside computed()/plain functions in
// dashboard.vue, so the stand-in needs to support both call shapes.
function makeTranslateStub() {
  const t = (key: string) => key
  ;(t as any).value = t
  return t
}

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: makeTranslateStub() }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

// Loaded only when it opens, which can be after the test
vi.mock('../../../../app/components/WellnessModal.vue', () => ({
  default: { render: () => null }
}))

// Captures the callbacks that both `app/stores/integrations.ts` and
// `app/pages/dashboard.vue` register via `onTaskCompleted`/`onTaskFailed`, so
// tests can simulate a Trigger.dev run reaching a terminal state without
// depending on the real realtime-runs composable.
type RunCallback = (run: any) => void | Promise<void>
const completedHandlers: Record<string, RunCallback[]> = {}
const failedHandlers: Record<string, RunCallback[]> = {}

function register(map: Record<string, RunCallback[]>, taskIdentifier: string, cb: RunCallback) {
  ;(map[taskIdentifier] ||= []).push(cb)
}

async function fireFailed(taskIdentifier: string, run: any) {
  for (const cb of failedHandlers[taskIdentifier] || []) {
    await cb(run)
  }
}

async function fireCompleted(taskIdentifier: string, run: any) {
  for (const cb of completedHandlers[taskIdentifier] || []) {
    await cb(run)
  }
}

const toastAdd = vi.fn()
const toastUpdate = vi.fn()

mockNuxtImport('useAppTranslate', () => () => ({ t: (key: string) => key }))
mockNuxtImport('useToast', () => () => ({
  add: toastAdd,
  update: toastUpdate,
  toasts: ref([])
}))

mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  runs: ref([]),
  onTaskCompleted: vi.fn((taskIdentifier: string, cb: RunCallback) =>
    register(completedHandlers, taskIdentifier, cb)
  ),
  onTaskFailed: vi.fn((taskIdentifier: string, cb: RunCallback) =>
    register(failedHandlers, taskIdentifier, cb)
  )
}))

mockNuxtImport('useAuth', () => () => ({ data: ref({ user: { id: 'a', timezone: 'UTC' } }) }))
mockNuxtImport('useAnalytics', () => () => ({ trackWidgetClick: vi.fn() }))
mockNuxtImport('useFormat', () => () => ({
  formatDate: vi.fn(() => ''),
  timezone: ref('UTC'),
  formatDateUTC: (date: string | Date) => new Date(date).toISOString().slice(0, 10),
  getUserLocalDate: () => new Date('2026-07-31T00:00:00.000Z')
}))
mockNuxtImport('useReleaseNotes', () => () => ({
  openReleaseModal: vi.fn()
}))
mockNuxtImport('useTriggerMonitor', () => () => ({
  toggle: vi.fn()
}))

// The performance scores card exposes a `refresh()` that the page's ingest
// success handler awaits via a template ref. The default shallow-stub has no
// such method, so give it one explicitly to avoid a spurious TypeError.
const PerformanceScoresCardStub = defineComponent({
  name: 'DashboardPerformanceScoresCard',
  setup(_, { expose }) {
    expose({ refresh: vi.fn() })
    return () => null
  }
})

const FuelingCard = defineComponent({
  props: ['nutrition', 'activeFeed', 'settings', 'loading', 'nutritionDate'],
  emits: ['refresh'],
  render: () => null
})

async function mountPage(stubs: Record<string, Component | boolean> = {}) {
  const mounted = mountSuspended(DashboardPage, {
    shallow: true,
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        UDashboardPanel: {
          template: '<div><slot name="header" /><slot name="body" /><slot /></div>'
        },
        UDashboardNavbar: {
          template:
            '<div><slot name="title" /><slot name="leading" /><slot name="right" /><slot /></div>'
        },
        LazyDashboardMonthlyComparisonCard: true,
        DashboardNutritionFuelingCard: FuelingCard,
        DashboardPerformanceScoresCard: PerformanceScoresCardStub,
        ...stubs
      }
    }
  })
  // The page and its cards wait a moment for slow answers, which a stopped clock would never end
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(PAGE_GRACE_MS + 500)
  const wrapper = await mounted

  await flushPromises()
  await nextTick()
  await nextTick()

  return wrapper
}

describe('Dashboard sync failure handling (CW-39)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    delete completedHandlers['ingest-all']
    delete failedHandlers['ingest-all']

    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/integrations/status') {
        return { integrations: [] }
      }
      if (url === '/api/profile/dashboard') {
        return { profile: null, dataSyncStatus: null, missingFields: [] }
      }
      if (url === '/api/user/onboarding-status') {
        return {
          signupMethod: 'unknown',
          currentStep: 'connect_data',
          steps: [],
          importState: 'idle',
          connectedProviders: [],
          hasIntegration: false,
          hasAnyData: false,
          hasUsableData: false,
          hasFirstInsight: false,
          activationComplete: false,
          showFullSetupHub: false,
          showCompactSetupCard: false,
          primaryProvider: null,
          workoutCount: 0,
          wellnessCount: 0,
          nutritionCount: 0,
          importErrorMessage: null,
          hasConsent: true,
          hasPrimaryGoal: true
        }
      }
      // Everything else the page might touch (nutrition, upcoming workouts,
      // recent activity, ...) is wrapped in try/catch, so a rejection is a
      // safe "no data" for anything we don't explicitly stub above.
      throw new Error(`Unhandled fetch in test: ${url}`)
    })
    ;(fetchMock as any).raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('resets syncingData and shows an error toast when the ingest-all run fails', async () => {
    await mountPage()

    const integrationStore = useIntegrationStore()
    integrationStore.syncingData = true

    await fireFailed('ingest-all', { error: { message: 'Ingestion blew up' } })
    await flushPromises()

    expect(integrationStore.syncingData).toBe(false)

    const errorCall = toastAdd.mock.calls.find((call) => call[0]?.color === 'error')
    expect(errorCall).toBeTruthy()
  })

  it('resets syncingData even when the failed run carries no error message', async () => {
    await mountPage()

    const integrationStore = useIntegrationStore()
    integrationStore.syncingData = true

    await fireFailed('ingest-all', {})
    await flushPromises()

    expect(integrationStore.syncingData).toBe(false)
    expect(toastAdd.mock.calls.some((call) => call[0]?.color === 'error')).toBe(true)
  })

  it('still resets syncingData and shows a success toast when ingest-all completes successfully', async () => {
    await mountPage()

    const integrationStore = useIntegrationStore()
    integrationStore.syncingData = true

    await fireCompleted('ingest-all', { output: { success: true, failedCount: 0, results: [] } })
    await flushPromises()

    expect(integrationStore.syncingData).toBe(false)

    const successCall = toastAdd.mock.calls.find((call) => call[0]?.color === 'success')
    expect(successCall).toBeTruthy()
  })

  it('shows a warning toast (not an error) when ingest-all completes with partial failures', async () => {
    await mountPage()

    const integrationStore = useIntegrationStore()
    integrationStore.syncingData = true

    await fireCompleted('ingest-all', {
      output: { success: false, failedCount: 2, results: [] }
    })
    await flushPromises()

    expect(integrationStore.syncingData).toBe(false)
    expect(toastAdd.mock.calls.some((call) => call[0]?.color === 'warning')).toBe(true)
    expect(toastAdd.mock.calls.some((call) => call[0]?.color === 'error')).toBe(false)
  })
})

describe('Dashboard sync completion forces profile refresh (CW-852)', () => {
  const fetchMock = vi.fn()

  function stubFetch() {
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/integrations/status') {
        return { integrations: [] }
      }
      if (url === '/api/profile/dashboard') {
        return {
          profile: { id: 'fresh-profile', ftp: 250 },
          dataSyncStatus: { latestWellnessDate: '2026-11-11' },
          missingFields: ['height']
        }
      }
      if (url === '/api/user/onboarding-status') {
        return {
          signupMethod: 'unknown',
          currentStep: 'connect_data',
          steps: [],
          importState: 'idle',
          connectedProviders: [],
          hasIntegration: false,
          hasAnyData: false,
          hasUsableData: false,
          hasFirstInsight: false,
          activationComplete: false,
          showFullSetupHub: false,
          showCompactSetupCard: false,
          primaryProvider: null,
          workoutCount: 0,
          wellnessCount: 0,
          nutritionCount: 0,
          importErrorMessage: null,
          hasConsent: true,
          hasPrimaryGoal: true
        }
      }
      throw new Error(`Unhandled fetch in test: ${url}`)
    })
    ;(fetchMock as any).raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    delete completedHandlers['ingest-all']
    delete completedHandlers['ingest-intervals']
    delete completedHandlers['ingest-strava']
    delete failedHandlers['ingest-all']
    delete failedHandlers['ingest-intervals']
    delete failedHandlers['ingest-strava']
    stubFetch()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function profileFetchCount() {
    return fetchMock.mock.calls.filter(([url]) => url === '/api/profile/dashboard').length
  }

  // With a preloaded/populated cache, a plain fetchProfile() early-returns and
  // never hits the network. Clearing the mock after priming the cache makes
  // the forced refresh observable: only fetchProfile(true) produces a call.
  async function primePopulatedCache() {
    await mountPage()
    const userStore = useUserStore()
    userStore.profile = { id: 'stale-profile', ftp: 200 } as any
    userStore.dataSyncStatus = { latestWellnessDate: '2026-11-01' }
    userStore.missingFields = ['weight', 'height']
    fetchMock.mockClear()
    return userStore
  }

  it('forces profile refresh when ingest-all completes despite a populated cache', async () => {
    const userStore = await primePopulatedCache()

    await fireCompleted('ingest-all', { output: { success: true, failedCount: 0, results: [] } })
    await flushPromises()

    expect(profileFetchCount()).toBeGreaterThan(0)
    expect(userStore.profile).toEqual({ id: 'fresh-profile', ftp: 250 })
    expect(userStore.dataSyncStatus).toEqual({ latestWellnessDate: '2026-11-11' })
    expect(userStore.missingFields).toEqual(['height'])
  })

  it('forces profile refresh when ingest-intervals completes despite a populated cache', async () => {
    const userStore = await primePopulatedCache()

    await fireCompleted('ingest-intervals', { output: { success: true } })
    await flushPromises()

    expect(profileFetchCount()).toBeGreaterThan(0)
    expect(userStore.profile).toEqual({ id: 'fresh-profile', ftp: 250 })
    expect(userStore.dataSyncStatus).toEqual({ latestWellnessDate: '2026-11-11' })
    expect(userStore.missingFields).toEqual(['height'])
  })

  it('forces profile refresh when ingest-strava completes despite a populated cache', async () => {
    const userStore = await primePopulatedCache()

    await fireCompleted('ingest-strava', { output: { success: true } })
    await flushPromises()

    expect(profileFetchCount()).toBeGreaterThan(0)
    expect(userStore.profile).toEqual({ id: 'fresh-profile', ftp: 250 })
    expect(userStore.dataSyncStatus).toEqual({ latestWellnessDate: '2026-11-11' })
    expect(userStore.missingFields).toEqual(['height'])
  })

  it('reloads a cached profile when the dashboard is opened again', async () => {
    useUserStore().profile = { name: 'Cached' } as any

    await mountPage()

    expect(fetchMock.mock.calls.some((call) => call[0] === '/api/profile/dashboard')).toBe(true)
  })
})

describe('Dashboard left open', () => {
  const fetchMock = vi.fn()
  const urls = () => fetchMock.mock.calls.map(([url]) => url)

  beforeEach(() => {
    setActivePinia(createPinia())
    delete completedHandlers['ingest-fit-file']
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-31T12:00:00Z'))
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/user/onboarding-status') return { activationComplete: true }
      if (url === '/api/plan-proposals/current') return { proposal: null }
      if (url === '/api/integrations/status') return { integrations: [] }
      return null
    })
    ;(fetchMock as any).raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does not show an earlier visit’s workouts as today’s when loading fails (CW-1441)', async () => {
    // The page's own store, which outlives it
    const store = useRecommendationStore(useNuxtApp().$pinia as any)
    store.startDay('2026-07-30')
    store.setTodayWorkouts([{ id: 'yesterday', date: '2026-07-30' }])
    store.todayRecommendation = { id: 'yesterday' }
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/user/onboarding-status') return { activationComplete: true }
      if (url === '/api/integrations/status') return { integrations: [] }
      if (url === '/api/workouts/planned/today') throw new Error('offline')
      if (url === '/api/recommendations/today') throw new Error('offline')
      return null
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const wrapper = await mountPage()

    expect(store.workoutsFailed).toBe(true)
    expect(store.todayWorkouts).toEqual([])
    expect(store.todayRecommendation).toBeNull()
    vi.mocked(console.error).mockRestore()
    wrapper.unmount()
  })

  it('loads the new day when the tab comes back after midnight', async () => {
    const wrapper = await mountPage({ DashboardPlanProposalCard: false })
    expect(urls()).toContain('/api/plan-proposals/current')
    const store = useRecommendationStore()
    store.todayRecommendation = { id: 'yesterday' }
    fetchMock.mockClear()

    vi.setSystemTime(new Date('2026-08-01T00:00:10Z'))
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    for (const state of ['hidden', 'visible'] as const) {
      visibility.mockReturnValue(state)
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      await flushPromises()
    }
    visibility.mockRestore()

    expect(urls().filter((url) => url === '/api/plan-proposals/current')).toHaveLength(1)
    expect(urls()).toEqual(
      expect.arrayContaining(['/api/recommendations/today', '/api/workouts/planned/today'])
    )
    expect(store.todayRecommendation).toBeNull()
    wrapper.unmount()
  })

  it('tries again when the new day could not be loaded', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
    })
    vi.setSystemTime(new Date('2026-07-31T23:59:50Z'))
    const wrapper = await mountPage()
    let online = false
    fetchMock.mockImplementation(async (url: string) => {
      if (!online) throw new Error('offline')
      if (url === '/api/workouts/planned/today') return [{ id: 'ride', date: '2026-08-01' }]
      return null
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.advanceTimersByTime(20_000)
    await flushPromises()
    expect(useRecommendationStore().todayWorkouts).toEqual([])

    online = true
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    expect(useRecommendationStore().todayWorkouts).toHaveLength(1)

    fetchMock.mockClear()
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    expect(urls()).toEqual([])
    vi.mocked(console.error).mockRestore()
    wrapper.unmount()
  })

  it('reloads after the wellness dialog closes', async () => {
    const wrapper = await mountPage()
    const vm = wrapper.vm as any
    vm.showWellnessModal = true
    await flushPromises()
    fetchMock.mockClear()
    vi.useFakeTimers()

    vm.showWellnessModal = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(2500)

    expect(urls()).toContain('/api/profile/dashboard')
    wrapper.unmount()
  })

  it('keeps the newer races when an older answer arrives last', async () => {
    const wrapper = await mountPage()
    const vm = wrapper.vm as any
    const older = Promise.withResolvers<unknown>()
    const answers = [older.promise, Promise.resolve([])]
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/events' ? answers.shift() : null
    )

    const first = vm.fetchDashboardEvents()
    await vm.fetchDashboardEvents()
    older.resolve([{ id: 'deleted' }])
    await first

    expect(vm.dashboardEvents).toEqual([])
    wrapper.unmount()
  })

  it('reloads once after several imported files', async () => {
    const wrapper = await mountPage()
    fetchMock.mockClear()
    vi.useFakeTimers()

    // Not awaited: each resolves only after the wait
    void fireCompleted('ingest-fit-file', {})
    void fireCompleted('ingest-fit-file', {})
    expect(urls()).toEqual([])
    await vi.advanceTimersByTimeAsync(2500)

    expect(urls().filter((url) => url === '/api/workouts/planned/today')).toHaveLength(1)
    wrapper.unmount()
  })
})

it('discards another athlete’s server workouts even during the first hydration', async () => {
  const app = useNuxtApp()
  const hydrating = app.isHydrating
  const stamp = useState('dashboard-render')
  const status = useState('onboarding-status')
  const store = useRecommendationStore()
  const fetch = vi.fn(async (url: string) => {
    if (url === '/api/user/onboarding-status') return { activationComplete: true }
    if (url === '/api/workouts/planned/today') throw new Error('offline')
    return {}
  })
  vi.stubGlobal('$fetch', fetch)
  try {
    app.isHydrating = true
    stamp.value = {
      renderedAt: Date.now() - 60000,
      accountId: 'a',
      athleteId: 'other',
      day: new Date().toISOString().slice(0, 10)
    }
    status.value = { activationComplete: true }
    store.setTodayWorkouts([{ title: 'Old ride' }])
    store.todayRecommendation = { id: 'old' }
    const wrapper = await mountPage()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(
      expect.arrayContaining([
        '/api/user/onboarding-status',
        '/api/workouts/planned/today',
        '/api/recommendations/today'
      ])
    )
    expect(store.todayWorkouts).toEqual([])
    expect(store.todayRecommendation).not.toEqual({ id: 'old' })
    wrapper.unmount()
  } finally {
    app.isHydrating = hydrating
    stamp.value = null
    status.value = null
    vi.unstubAllGlobals()
  }
})

it('labels today in the coached athlete’s timezone after loading their profile', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-07-31T12:00:00Z'))
  const coaching = useCoachingStore()
  coaching.actingAsUserId = 'athlete'
  vi.stubGlobal('$fetch', async (url: string) => {
    if (url === '/api/user/onboarding-status') return { activationComplete: true }
    if (url === '/api/profile/dashboard') {
      return { profile: { id: 'athlete', timezone: 'Pacific/Kiritimati' } }
    }
    return []
  })
  try {
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Saturday, August 1')
    const page = wrapper.vm as any
    page.openWellnessModal()
    expect(page.wellnessModalDate.toISOString().slice(0, 10)).toBe('2026-08-01')
    wrapper.unmount()
  } finally {
    coaching.actingAsUserId = null
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

describe('Dashboard nutrition refresh', () => {
  const reads: Array<ReturnType<typeof Promise.withResolvers<{ waterMl: number }>>> = []
  const dates: string[] = []

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(new Date('2026-07-31T09:59:59Z'))
    setActivePinia(createPinia())
    vi.stubGlobal('$fetch', async (url: string) => {
      if (url === '/api/user/onboarding-status') return { activationComplete: true }
      if (url === '/api/profile/dashboard') return { profile: { timezone: 'Pacific/Kiritimati' } }
      if (url === '/api/profile/nutrition') return { settings: { version: reads.length } }
      if (url === '/api/nutrition/active-feed') return { version: reads.length }
      if (url.startsWith('/api/nutrition/')) {
        const read = Promise.withResolvers<{ waterMl: number }>()
        reads.push(read)
        dates.push(url.split('/').pop()!)
        return read.promise
      }
      return []
    })
  })

  afterEach(() => {
    reads.length = 0
    dates.length = 0
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('refreshes nutrition after a plan change', async () => {
    const proposal = defineComponent({ emits: ['changed'], template: '<div />' })
    const wrapper = await mountPage({ DashboardPlanProposalCard: proposal })
    wrapper.getComponent(proposal).vm.$emit('changed')
    await flushPromises()
    expect(reads).toHaveLength(2)
    for (const read of reads) read.resolve({ waterMl: 250 })
    wrapper.unmount()
  })
  it('keeps only the latest nutrition, feed and settings when refreshes overlap', async () => {
    const wrapper = await mountPage()
    try {
      const card = wrapper.getComponent(FuelingCard)
      card.vm.$emit('refresh')
      card.vm.$emit('refresh')
      reads[1]!.resolve({ waterMl: 500 })
      await flushPromises()
      expect(card.props('loading')).toBe(true)
      reads[2]!.resolve({ waterMl: 750 })
      await flushPromises()
      reads[0]!.resolve({ waterMl: 250 })
      await flushPromises()
      expect(card.props()).toMatchObject({
        loading: false,
        nutrition: { waterMl: 750 },
        activeFeed: { version: 3 },
        settings: { version: 3 }
      })
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the new day when yesterday’s nutrition arrives last', async () => {
    const wrapper = await mountPage()
    try {
      const card = wrapper.getComponent(FuelingCard)
      await vi.advanceTimersByTimeAsync(1000 + MIDNIGHT_SPREAD_MS)
      reads[1]!.resolve({ waterMl: 250 })
      await flushPromises()
      reads[0]!.resolve({ waterMl: 2000 })
      await flushPromises()
      expect(card.props()).toMatchObject({
        nutritionDate: '2026-08-01',
        nutrition: { waterMl: 250 },
        activeFeed: { version: 2 },
        settings: { version: 2 }
      })
    } finally {
      wrapper.unmount()
    }
  })

  it('passes the displayed date to quick add even if the record has a different date', async () => {
    const quickAdd = defineComponent({ props: ['date'], render: () => null })
    const wrapper = await mountSuspended(NutritionFuelingCard, {
      shallow: true,
      props: {
        nutritionDate: '2026-08-01',
        nutrition: { date: '2026-07-31', waterMl: 100 },
        activeFeed: null
      },
      global: { stubs: { DashboardHydrationQuickCard: quickAdd } }
    })
    try {
      expect(wrapper.getComponent(quickAdd).props('date')).toBe('2026-08-01')
    } finally {
      wrapper.unmount()
    }
  })

  it('rejects a reply after athlete midnight even before the day timer runs', async () => {
    const wrapper = await mountPage()
    try {
      const card = wrapper.getComponent(FuelingCard)
      vi.setSystemTime(new Date('2026-07-31T10:00:00Z'))
      reads[0]!.resolve({ waterMl: 2000 })
      await flushPromises()
      expect(card.props('nutrition')).toBeNull()
      expect(card.props('loading')).toBe(true)
      await vi.advanceTimersByTimeAsync(1000 + MIDNIGHT_SPREAD_MS)
      expect(dates).toEqual(['2026-07-31', '2026-08-01'])
      expect(wrapper.text()).toContain('Saturday, August 1')
      expect(card.props('nutritionDate')).toBe('2026-08-01')
      reads[1]!.resolve({ waterMl: 250 })
      await flushPromises()
      expect(card.props('nutrition')).toEqual({ waterMl: 250 })
    } finally {
      wrapper.unmount()
    }
  })
})

describe('Dashboard server data on hydration', () => {
  const endpoints = [
    '/api/user/onboarding-status',
    '/api/workouts/planned/today',
    '/api/recommendations/today'
  ]
  const fetch = vi.fn(async (url: string) => {
    if (endpoints.includes(url)) throw new Error('offline')
    if (url === '/api/profile/dashboard') return { profile: { id: 'a', timezone: 'UTC' } }
    return []
  })
  let hydrating: boolean | undefined
  beforeEach(() => {
    hydrating = useNuxtApp().isHydrating
    useNuxtApp().isHydrating = true
    vi.stubGlobal('$fetch', fetch)
    fetch.mockClear()
    const user = useUserStore()
    user.profile = { id: 'a', timezone: 'UTC' }
    user.profileHydratedFromSsr = true
    useState('onboarding-status').value = { activationComplete: true }
    useRecommendationStore().startDay(new Date().toISOString().slice(0, 10), 'a')
    useRecommendationStore().setTodayWorkouts([{ title: 'Ride' }])
    useRecommendationStore().todayRecommendation = { id: 'advice' }
  })
  afterEach(() => {
    useNuxtApp().isHydrating = hydrating
    useState('dashboard-render').value = null
    useState('onboarding-status').value = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function hydrate(
    age: number,
    skew = 0,
    type = 'navigate',
    stubs: Record<string, Component> = {}
  ) {
    useState('dashboard-render').value = {
      accountId: 'a',
      athleteId: 'a',
      day: new Date().toISOString().slice(0, 10),
      renderedAt: Date.now() + skew
    }
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { type, responseStart: 100 }
    ] as PerformanceNavigationTiming[])
    vi.spyOn(performance, 'now').mockReturnValue(100 + age)
    await flushPromises()
    fetch.mockClear()
    return mountPage(stubs)
  }

  it.each([0, -120000, 120000])('reuses a slow fresh page with clock offset %i', async (skew) => {
    const wrapper = await hydrate(10000, skew)
    const calls = fetch.mock.calls.map(([url]) => url)
    for (const url of [...endpoints, '/api/profile/dashboard']) expect(calls).not.toContain(url)
    wrapper.unmount()
  })

  it.each([
    [60000, 'navigate'],
    [100, 'back_forward']
  ] as const)('refreshes after %i ms on %s and preserves data on failure', async (age, type) => {
    const wrapper = await hydrate(age, 0, type)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining(endpoints))
    expect(useState('onboarding-status').value).toEqual({ activationComplete: true })
    expect(useRecommendationStore().todayWorkouts).toEqual([{ title: 'Ride' }])
    expect(useRecommendationStore().todayRecommendation).toEqual({ id: 'advice' })
    wrapper.unmount()
  })

  it('keeps the existing answer visible while refreshing an older page', async () => {
    const advice = Promise.withResolvers<{ id: string }>()
    vi.stubGlobal('$fetch', (url: string) =>
      url === '/api/recommendations/today' ? advice.promise : fetch(url)
    )
    const wrapper = await hydrate(60000)
    const store = useRecommendationStore()
    try {
      expect(store.loading).toBe(false)
      expect(store.todayRecommendation).toEqual({ id: 'advice' })
      expect(store.todayWorkouts).toEqual([{ title: 'Ride' }])
      advice.resolve({ id: 'updated' })
      await flushPromises()
      expect(store.todayRecommendation).toEqual({ id: 'updated' })
    } finally {
      wrapper.unmount()
    }
  })

  it('draws the cards the server had no answer for as loading, until the browser has it', async () => {
    const delivered = useState<string[]>('page:today:delivered')
    delivered.value = ['events', 'pmc']
    const drawn: Record<string, boolean[]> = { activity: [], upcoming: [], nutrition: [] }
    const card = (name: string) =>
      defineComponent({
        props: ['loading'],
        setup: (props) => () => void drawn[name]!.push(Boolean(props.loading))
      })
    const wrapper = await hydrate(100, 0, 'navigate', {
      DashboardRecentActivityCard: card('activity'),
      DashboardNextUpCard: card('upcoming'),
      DashboardNutritionFuelingCard: card('nutrition')
    })
    try {
      for (const [name, loading] of Object.entries(drawn)) {
        expect([name, loading[0], loading.at(-1)]).toEqual([name, true, false])
      }
    } finally {
      delivered.value = []
      wrapper.unmount()
    }
  })

  it('reloads a live page restored from the back/forward cache', async () => {
    const wrapper = await hydrate(100)
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))
    expect(reload).not.toHaveBeenCalled()
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    expect(reload).toHaveBeenCalled()
    wrapper.unmount()
  })
})

it('replaces day-specific widgets at athlete midnight and ignores late replies', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-07-31T09:59:59Z'))
  const routes = [
    '/api/workouts/planned/today',
    '/api/recommendations/today',
    '/api/checkin/today',
    '/api/workouts/planned/upcoming',
    '/api/performance/pmc'
  ]
  const requests = routes.map(() => [
    Promise.withResolvers<unknown>(),
    Promise.withResolvers<unknown>()
  ])
  const counts = routes.map(() => 0)
  vi.stubGlobal('$fetch', async (url: string) => {
    if (url === '/api/user/onboarding-status') return { activationComplete: true }
    if (url === '/api/profile/dashboard') return { profile: { timezone: 'Pacific/Kiritimati' } }
    const index = routes.indexOf(url)
    if (index >= 0) return requests[index]![counts[index]!++]!.promise
    return []
  })
  const wrapper = await mountPage()
  try {
    const store = useRecommendationStore()
    const checkin = useCheckinStore()
    const page = wrapper.vm as any
    store.setTodayWorkouts([{ id: 'old' }])
    store.todayRecommendation = { id: 'old' }
    checkin.currentCheckin = { id: 'old' }
    page.upcomingWorkouts = [{ id: 'old' }]
    page.dashboardPmcData = { id: 'old' }
    expect(counts).toEqual([1, 1, 1, 1, 1])
    await vi.advanceTimersByTimeAsync(1000 + MIDNIGHT_SPREAD_MS)
    expect(counts).toEqual([2, 2, 2, 2, 2])
    expect(page.dashboardPmcData).toBeNull()
    expect(page.loadingDashboardPmc).toBe(true)
    expect(store.todayWorkouts).toEqual([])
    expect(store.todayRecommendation).toBeNull()
    expect(checkin.currentCheckin).toBeNull()
    expect(page.upcomingWorkouts).toEqual([])
    for (const index of [1, 0]) {
      const row = { id: index === 1 ? 'new' : 'late' }
      const replies = [[row], row, row, { workouts: [row] }, row]
      requests.forEach((pair, route) => pair[index]!.resolve(replies[route]))
      await flushPromises()
      expect(store.todayWorkouts).toEqual([{ id: 'new' }])
      expect(store.todayRecommendation).toEqual({ id: 'new' })
      expect(checkin.currentCheckin).toEqual({ id: 'new' })
      expect(page.upcomingWorkouts).toEqual([{ id: 'new' }])
      expect(page.dashboardPmcData).toEqual({ id: 'new' })
      expect(page.loadingDashboardPmc).toBe(false)
    }
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

describe('Dashboard when setup status is unavailable', () => {
  const setupUrl = '/api/user/onboarding-status'
  const upcomingUrl = '/api/workouts/planned/upcoming'

  beforeEach(() => {
    useState('onboarding-status').value = null
  })

  afterEach(() => {
    useState('onboarding-status').value = null
    vi.unstubAllGlobals()
  })

  it('loads the grid and retries only setup without hiding the upcoming workout', async () => {
    const retry = Promise.withResolvers<{ activationComplete: boolean }>()
    const setup = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise)
    const fetch = vi.fn(async (url: string) => {
      if (url === setupUrl) return setup()
      if (url === upcomingUrl) {
        return {
          workouts: [{ id: 'later', title: 'Weekend ride', date: '2099-07-31', type: 'Ride' }]
        }
      }
      if (url === '/api/profile/dashboard') return { profile: { timezone: 'UTC' } }
      if (url === '/api/integrations/status') return { integrations: [] }
      return []
    })
    vi.stubGlobal('$fetch', fetch)

    const wrapper = await mountPage({
      DashboardNextUpCard: false,
      NuxtLink: { template: '<a><slot /></a>' },
      UButton: { props: ['loading'], template: '<button :disabled="loading"><slot /></button>' }
    })
    expect(wrapper.text()).toContain('Weekend ride')
    expect(wrapper.text()).not.toContain('upcoming_workouts_empty')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(
      expect.arrayContaining([
        '/api/workouts/planned/today',
        '/api/recommendations/today',
        '/api/checkin/today',
        '/api/activity/recent',
        '/api/events',
        '/api/performance/pmc',
        '/api/nutrition/active-feed'
      ])
    )
    expect(wrapper.get('[role="alert"]').text()).toContain('setup_status_load_failed')
    fetch.mockClear()
    const button = wrapper.get('[role="alert"] + button')
    await button.trigger('click')
    expect(button.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Weekend ride')

    retry.resolve({ activationComplete: true })
    await flushPromises()
    expect(wrapper.text()).not.toContain('setup_status_load_failed')
    expect(wrapper.text()).toContain('Weekend ride')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([setupUrl])
  })

  it('counts down to a race that moved, and keeps the races when they cannot be read', async () => {
    let race: { id: string; title: string; date: string } | null = {
      id: 'race',
      title: 'City run',
      date: '2099-08-02'
    }
    vi.stubGlobal('$fetch', async (url: string) => {
      if (url === setupUrl) return { activationComplete: true }
      if (url !== '/api/events') return []
      if (!race) throw new Error('offline')
      return [race]
    })
    const NextUp = defineComponent({ props: ['events'], render: () => null })
    const wrapper = await mountPage({ DashboardNextUpCard: NextUp })
    const refresh = async () => {
      void completedHandlers['ingest-garmin']!.at(-1)!({})
      await new Promise((resolve) => setTimeout(resolve, 2100))
      await flushPromises()
    }

    race = { ...race, date: '2099-10-02' }
    await refresh()
    expect(wrapper.getComponent(NextUp).props('events')).toEqual([race])

    const moved = race
    race = null
    await refresh()
    expect(wrapper.getComponent(NextUp).props('events')).toEqual([moved])
  }, 15_000)

  it('still holds back the grid for an athlete who needs the full setup view', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url === setupUrl) return { showFullSetupHub: true, activationComplete: false }
      return []
    })
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountPage()
    expect(wrapper.findComponent(FuelingCard).exists()).toBe(false)
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain(upcomingUrl)
  })
})

describe('Dashboard nutrition card', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the journal of today when only the nutrition settings fail', async () => {
    setActivePinia(createPinia())
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/nutrition/2026-07-31') return { id: 'journal' }
      if (url === '/api/integrations/status') return { integrations: [] }
      throw new Error(`Unhandled fetch in test: ${url}`)
    })
    ;(fetchMock as any).raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-31T12:00:00Z') })

    const wrapper = await mountPage()
    await flushPromises()

    expect(wrapper.findComponent(FuelingCard).props('nutrition')).toEqual({ id: 'journal' })
    wrapper.unmount()
    vi.useRealTimers()
  })
})

// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import DashboardPage from '../../../../app/pages/dashboard.vue'
import { useIntegrationStore } from '../../../../app/stores/integrations'
import { useUserStore } from '../../../../app/stores/user'
import { useRecommendationStore } from '../../../../app/stores/recommendations'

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

mockNuxtImport('useAnalytics', () => () => ({ trackWidgetClick: vi.fn() }))
const athlete = vi.hoisted(() => ({ date: '2026-07-31' }))
mockNuxtImport('useFormat', () => () => ({
  formatDate: vi.fn(() => ''),
  formatDateUTC: (date: Date) => date.toISOString().slice(0, 10),
  getUserLocalDate: () => new Date(`${athlete.date}T00:00:00.000Z`)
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

async function mountPage() {
  const wrapper = await mountSuspended(DashboardPage, {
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
        DashboardPerformanceScoresCard: PerformanceScoresCardStub
      }
    }
  })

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
    athlete.date = '2026-07-31'
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/user/onboarding-status') return { activationComplete: true }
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

  it('loads the new day when the tab comes back after midnight', async () => {
    const wrapper = await mountPage()
    const store = useRecommendationStore()
    store.todayRecommendation = { id: 'yesterday' }
    fetchMock.mockClear()

    athlete.date = '2026-08-01'
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    for (const state of ['hidden', 'visible'] as const) {
      visibility.mockReturnValue(state)
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      await flushPromises()
    }
    visibility.mockRestore()

    expect(urls()).toEqual(
      expect.arrayContaining(['/api/recommendations/today', '/api/workouts/planned/today'])
    )
    expect(store.todayRecommendation).toBeNull()
    wrapper.unmount()
  })

  it('tries again when the new day could not be loaded', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const wrapper = await mountPage()
    let online = false
    fetchMock.mockImplementation(async (url: string) => {
      if (!online) throw new Error('offline')
      if (url === '/api/workouts/planned/today') return [{ id: 'ride', date: '2026-08-01' }]
      return null
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    athlete.date = '2026-08-01'
    vi.advanceTimersByTime(60_000)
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

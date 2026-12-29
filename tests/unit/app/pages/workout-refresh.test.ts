// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { Window } from 'happy-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import WorkoutTable from '../../../../app/components/workouts/WorkoutTable.vue'
import WorkoutPage from '../../../../app/pages/workouts/[id]/index.vue'

const { toast, navigate, listeners } = vi.hoisted(() => ({
  toast: vi.fn(),
  navigate: vi.fn(),
  listeners: [] as { refresh: () => unknown; isRelevant: (event: any) => boolean }[]
}))
mockNuxtImport('useActivityRealtime', () => (refresh: any, isRelevant: any) => {
  listeners.push({ refresh, isRelevant })
})
mockNuxtImport('useToast', () => () => ({ add: toast }))
mockNuxtImport('navigateTo', () => navigate)
mockNuxtImport('useFormat', (original: any) => () => ({
  ...original(),
  timezone: ref('Europe/Berlin')
}))
mockNuxtImport('useRoute', () => () => ({
  path: '/workouts/w1',
  fullPath: '/workouts/w1',
  params: { id: 'w1' },
  query: {},
  hash: '',
  meta: {},
  matched: []
}))
vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return {
    useTranslate: () => ({ t: ref((key: string) => key) }),
    useTolgee: () => ref({ getLanguage: () => 'en', on: () => ({ unsubscribe: () => {} }) })
  }
})

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.clearAllMocks()
})

const ride = (extra = {}) => ({
  id: 'w1',
  title: 'Ride',
  type: 'Ride',
  date: '2026-06-01T22:30:00Z',
  tags: [],
  ...extra
})

let unmount = () => {}
const open = async (answer: () => unknown) => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string) => (/^\/api\/workouts\/w1(\?|$)/.test(url) ? answer() : []))
  )
  const wrapper = await mountSuspended(WorkoutPage, {
    shallow: true,
    global: { stubs: { UDashboardPanel: { template: '<div><slot name="body" /></div>' } } }
  })
  await flushPromises()
  unmount = () => wrapper.unmount()
  return wrapper.vm as any
}

describe('refreshing an open workout', () => {
  it('loads the new link after a refused unlink (CW-1430)', async () => {
    let plannedWorkoutId = 'plan-a'
    const page = await open(() => ride({ plannedWorkoutId }))
    plannedWorkoutId = 'plan-b'
    const load = globalThis.$fetch as any
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/unlink')) throw Object.assign(new Error('Linked'), { statusCode: 409 })
        return load(url)
      })
    )
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    await page.unlinkPlannedWorkout()

    expect(page.workout.plannedWorkoutId).toBe('plan-b')
  })

  it('keeps the page mounted while it loads and when it fails', async () => {
    let answer: () => unknown = () => ride()
    const page = await open(() => answer())
    let fail!: (error: Error) => void
    answer = () => new Promise((_, reject) => (fail = reject))

    const refresh = page.fetchWorkout()
    expect(page.loading).toBe(false)
    fail(new Error('down'))
    await refresh

    expect(page.workout.title).toBe('Ride')
    expect(page.error).toBeNull()
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
  })

  it.each([
    ['drops the interval analysis of the old values', { type: 'Run' }, null],
    ['keeps it after a rename', { title: 'New' }, { intervals: [] }]
  ])('%s when a new one fails to load', async (_name, change, shown) => {
    const recorded = { streams: { watts: [200], updatedAt: '2026-06-01' } }
    let current: object = recorded
    let hasFailed = false
    const page = await open(() => ride(current))
    const load = globalThis.$fetch as any
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) => {
        if (!url.endsWith('/intervals')) return load(url)
        if (hasFailed) throw new Error('down')
        return { intervals: [] }
      })
    )
    await page.fetchWorkout()
    await flushPromises()
    expect(page.intervalAnalysis).toEqual({ intervals: [] })

    vi.spyOn(console, 'error').mockImplementation(() => {})
    hasFailed = true
    current = { ...recorded, ...change }
    await page.fetchWorkout()
    await flushPromises()
    expect(page.intervalAnalysis).toEqual(shown)
  })

  it('follows a change made elsewhere and shows that the recording was deleted', async () => {
    let answer: () => unknown = () => ride()
    listeners.length = 0
    const page = await open(() => answer())
    const { refresh, isRelevant } = listeners.at(-1)!
    expect(isRelevant({ entityType: 'workout', entityId: 'w1' })).toBe(true)
    expect(isRelevant({ entityType: 'bulk' })).toBe(true)
    expect(isRelevant({ entityType: 'workout', entityId: 'w2' })).toBe(false)
    expect(isRelevant({ entityType: 'planned_workout' })).toBe(false)

    answer = () => ride({ title: 'New' })
    await refresh()
    expect(page.workout.title).toBe('New')

    vi.spyOn(console, 'error').mockImplementation(() => {})
    answer = () => Promise.reject(Object.assign(new Error('down'), { statusCode: 502 }))
    await refresh()
    expect(page.workout.title).toBe('New')
    expect(toast).not.toHaveBeenCalled()

    answer = () => Promise.reject(Object.assign(new Error('gone'), { statusCode: 404 }))
    await refresh()
    expect(page.workout).toBeNull()
    expect(page.error).toBeTruthy()

    // The page must not end up empty when the next look at it fails otherwise
    answer = () => Promise.reject(Object.assign(new Error('down'), { statusCode: 502 }))
    await refresh()
    expect(page.error).toBeTruthy()
  })

  it('does not load a workout again that was just deleted here', async () => {
    listeners.length = 0
    const page = await open(() => ride())
    const { refresh } = listeners.at(-1)!
    let leave!: () => void
    const push = vi
      .spyOn(useRouter(), 'push')
      .mockImplementation(() => new Promise<void>((resolve) => (leave = resolve)))
    const deletion = page.deleteWorkout()
    await flushPromises()
    expect(push).toHaveBeenCalledWith('/activities')

    const request = globalThis.$fetch as any
    request.mockClear()
    await refresh()
    expect(request).not.toHaveBeenCalled()
    leave()
    await deletion
    push.mockRestore()
  })

  it('ignores the answer to an earlier request that arrives last', async () => {
    let answer: () => unknown = () => ride()
    const page = await open(() => answer())
    const answers: ((value: unknown) => void)[] = []
    answer = () => new Promise((resolve) => answers.push(resolve))

    void page.fetchWorkout()
    void page.fetchWorkout()
    answers[1]!(ride({ title: 'New' }))
    await flushPromises()
    answers[0]!(ride({ title: 'Old' }))
    await flushPromises()

    expect(page.workout.title).toBe('New')
  })
})

it("goes to the day after the athlete's own day", async () => {
  const page = await open(() => ride())
  page.navigateDate(1)

  expect(navigate).toHaveBeenCalledWith({ path: '/activities', query: { date: '2026-06-03' } })
})

it('finds out that an analysis has ended when no message arrives', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  let status = 'PROCESSING'
  const page = await open(() =>
    ride({ aiAnalysisStatus: status, updatedAt: new Date().toISOString() })
  )
  expect(page.isAnalyzingWorkout).toBe(true)
  status = 'COMPLETED'

  await vi.advanceTimersByTimeAsync(60_000)
  await flushPromises()

  expect(page.isAnalyzingWorkout).toBe(false)
  expect(page.workout.aiAnalysisStatus).toBe('COMPLETED')
})

it('does not ask the server while the tab is hidden or the page is left', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const answer = vi.fn(() =>
    ride({ aiAnalysisStatus: 'PROCESSING', updatedAt: new Date().toISOString() })
  )
  await open(answer)
  answer.mockClear()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)

  await vi.advanceTimersByTimeAsync(120_000)
  expect(answer).not.toHaveBeenCalled()

  hidden.mockRestore()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(answer).toHaveBeenCalledTimes(1)

  unmount()
  await vi.advanceTimersByTimeAsync(120_000)
  expect(answer).toHaveBeenCalledTimes(1)
})

it('keeps the delete confirmation open on a rejected activity deletion', async () => {
  const page = await open(() => ride())
  page.isDeleteModalOpen = true
  vi.stubGlobal('$fetch', vi.fn().mockRejectedValue(new Error('offline')))
  await page.deleteWorkout()
  expect(page.isDeleteModalOpen).toBe(true)
  expect(page.deleting).toBe(false)
})

it.each(['table', 'detail'])('reuses the library creation id on a %s retry', async (view) => {
  const page =
    view === 'detail'
      ? await open(() => ride())
      : ((
          await mountSuspended(WorkoutTable, {
            shallow: true,
            props: {
              workouts: [],
              loading: false,
              currentPage: 1,
              totalWorkouts: 0
            }
          })
        ).vm as any)
  const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
  vi.stubGlobal('$fetch', send)
  await page.saveToLibrary(ride())
  await page.saveToLibrary(ride())
  await page.saveToLibrary(ride())
  const ids = send.mock.calls.map(([, options]) => options.body.creationId)
  expect(ids).toHaveLength(3)
  expect(ids[0]).toEqual(expect.any(String))
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

it('keeps toolbar-only controls out of the workout menu keyboard order', async ({
  onTestFinished
}) => {
  const { happyDOM } = window as unknown as Window
  const width = window.innerWidth
  happyDOM.setViewport({ width: 1280 })
  onTestFinished(() => happyDOM.setViewport({ width }))
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string) => (url === '/api/workouts/w1' ? ride() : []))
  )
  const wrapper = await mountSuspended(WorkoutPage, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="header" /></div>' },
        UDashboardNavbar: { template: '<div><slot name="right" /></div>' },
        UDropdownMenu: {
          props: ['items'],
          template: '<div><span v-for="item in items.flat()">{{ item.label }}</span></div>'
        }
      }
    }
  })
  await flushPromises()
  expect(wrapper.findAll('span').map((item) => item.text())).toEqual([
    'detail_save_to_library',
    'detail_add_to_comparison',
    'controls_edit',
    'detail_debug_intervals',
    'controls_delete'
  ])
})

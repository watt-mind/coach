// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import DataPage from '../../../../app/pages/data.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  onCompleted: new Map<string, (run: object) => Promise<void>>()
}))
mockNuxtImport('useToast', () => () => ({ add: mocks.toast }))
mockNuxtImport('useUserRunsState', () => () => ({
  runs: ref([]),
  onTaskCompleted: (task: string, callback: (run: object) => Promise<void>) =>
    mocks.onCompleted.set(task, callback),
  onTaskFailed: () => {}
}))
mockNuxtImport('useFormat', () => () => ({ timezone: ref('America/Los_Angeles') }))

afterEach(() => vi.unstubAllGlobals())

it('counts the whole wellness and nutrition history and pages nutrition on the server', async () => {
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString()
  const wellness = Array.from({ length: 200 }, (_, i) => ({ id: `w${i}`, date: day(i), hrv: 50 }))
  const movedWeight = { id: null, date: day(300), weight: 70 }
  const fetch = vi.fn(async (url: string, options?: any): Promise<any> => {
    if (url === '/api/wellness') {
      const { compact, startDate, endDate } = options.query
      if (compact) return [...wellness, movedWeight]
      return wellness
        .filter(({ date }) => date >= startDate && date <= endDate)
        .map((entry) => ({ ...entry, spO2: 97 }))
    }
    if (url === '/api/nutrition') return { total: 100, nutrition: [] }
    if (url === '/api/workouts/count') return { count: 0 }
    return []
  })
  vi.stubGlobal('$fetch', fetch)

  const wrapper = await mountSuspended(DataPage, { shallow: true })
  await flushPromises()
  const page = wrapper.vm as any

  expect(page.dataSummary).toMatchObject({ wellness: 200, nutrition: 100 })
  expect(page.fitnessTotalItems).toBe(200)
  expect(page.nutritionTotalItems).toBe(100)

  page.nutritionPage = 3
  await page.fetchNutritionData()
  expect(fetch).toHaveBeenLastCalledWith('/api/nutrition', {
    query: { limit: 14, offset: 28, includeTotal: true }
  })
  // One request for the whole wellness history, and the complete days of the shown page only
  const wellnessCalls = fetch.mock.calls.filter(([url]) => url === '/api/wellness')
  expect(wellnessCalls).toEqual([
    ['/api/wellness', { query: { allTime: true, compact: true } }],
    ['/api/wellness', { query: { startDate: day(186), endDate: day(199) } }]
  ])
  expect(page.fitnessData).toHaveLength(14)
  expect(page.fitnessData[0]).toMatchObject({ id: 'w199', spO2: 97 })

  // The answer for a page that was left does not replace the one shown now
  let answerSlowly = (_: any) => {}
  fetch.mockImplementationOnce(() => new Promise((resolve) => (answerSlowly = resolve)))
  const slow = page.fetchNutritionData()
  page.nutritionPage = 4
  fetch.mockResolvedValueOnce({ total: 100, nutrition: [{ id: 'page-4' }] })
  await page.fetchNutritionData()
  answerSlowly({ total: 100, nutrition: [{ id: 'page-3' }] })
  await slow
  expect(page.nutritionData).toEqual([{ id: 'page-4' }])
  wrapper.unmount()
})

it('says that nothing started, and reloads the list when an analysis ends (CW-1515)', async () => {
  let answer: object = { triggered: 0, message: 'No workouts need analysis' }
  const fetch = vi.fn(async (url: string): Promise<any> => {
    if (url === '/api/workouts/analyze-all') return answer
    return url === '/api/workouts/count' ? { count: 1 } : []
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(DataPage, { shallow: true })
  await flushPromises()
  const page = wrapper.vm as any
  mocks.toast.mockClear()

  await page.analyzeAllWorkouts()
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: 'analyze_all_nothing_new', color: 'info' })
  )
  expect(page.analyzingWorkouts).toBe(false)

  answer = { triggered: 1, results: [{ queued: true, jobId: 'run-1' }] }
  await page.analyzeAllWorkouts()
  expect(page.analyzingWorkouts).toBe(true)
  const reloads = () => fetch.mock.calls.filter(([url]) => url === '/api/workouts').length
  const before = reloads()
  await mocks.onCompleted.get('analyze-workout')!({ id: 'run-1' })
  expect(reloads()).toBe(before + 1)
  expect(page.analyzingWorkouts).toBe(false)
  wrapper.unmount()
})

it('shows the days, states and pages the athlete has', async () => {
  let workoutCount = 16
  let nutritionTotal = 15
  const days = [
    { id: 'oxygen', date: '2026-01-05T00:00:00.000Z', hrv: null, spO2: 97 },
    { id: 'mood', date: '2026-01-04T00:00:00.000Z', hrv: null, spO2: null, mood: 3 }
  ]
  const fetch = vi.fn(async (url: string, options?: any): Promise<any> => {
    if (url === '/api/wellness') return days
    if (url === '/api/nutrition') {
      const { offset = 0 } = options.query
      return { total: nutritionTotal, nutrition: offset < nutritionTotal ? [{ id: 'n' }] : [] }
    }
    if (url === '/api/workouts/count') return { count: workoutCount }
    if (url === '/api/workouts') {
      return options.query.offset < workoutCount
        ? [{ id: 'w', title: 'Evening ride', date: '2026-01-06T04:00:00.000Z', durationSec: 60 }]
        : []
    }
    if (url === '/api/planned-workouts') {
      return [{ id: 'p', title: 'Run', date: '2026-01-05', completionStatus: 'SKIPPED' }]
    }
    return []
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(DataPage, {
    shallow: true,
    global: {
      stubs: { UDashboardPanel: { template: '<div><slot name="body" /></div>' } }
    }
  })
  await flushPromises()
  const page = wrapper.vm as any

  // Only an oxygen reading: counted and listed. Nothing for the table: neither
  expect(page.dataSummary.wellness).toBe(1)
  expect(page.fitnessData.map((day: any) => day.id)).toEqual(['oxygen'])

  const rowOf = (title: string) =>
    wrapper
      .findAll('tr')
      .find((row) => row.text().includes(title))!
      .text()
  // 20:00 on 5 January in Los Angeles
  expect(rowOf('Evening ride')).toContain('Jan 5, 2026')
  expect(rowOf('Run')).toMatch(/skipped/i)

  // The last row of page two was deleted elsewhere
  workoutCount = 15
  page.workoutsPage = 2
  await page.fetchRecentWorkouts()
  expect(page.workoutsPage).toBe(1)
  expect(page.recentWorkouts).toHaveLength(1)

  nutritionTotal = 14
  page.nutritionPage = 2
  await page.fetchNutritionData()
  expect(page.nutritionPage).toBe(1)
  expect(page.nutritionData).toHaveLength(1)

  page.plannedWorkoutsPage = 2
  await page.fetchPlannedWorkouts()
  expect(page.plannedWorkoutsPage).toBe(1)
  expect(page.plannedWorkouts).toHaveLength(1)
  wrapper.unmount()
})

it('loads days that are more than ten years apart (CW-1517)', async () => {
  const days = ['2026-01-05', '2026-01-04', '2014-03-01'].map((date) => ({
    id: date,
    date: `${date}T00:00:00.000Z`,
    restingHr: 50
  }))
  const ranges: string[][] = []
  const fetch = vi.fn(async (url: string, options?: any): Promise<any> => {
    if (url !== '/api/wellness') return []
    const { compact, startDate, endDate } = options.query
    if (compact) return days
    ranges.push([startDate, endDate])
    if (Date.parse(endDate) - Date.parse(startDate) > 3660 * 86_400_000) throw new Error('400')
    return days
      .filter(({ date }) => date >= startDate && date <= endDate)
      .map((day) => ({ ...day, spO2: 97 }))
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(DataPage, { shallow: true })
  await flushPromises()

  expect((wrapper.vm as any).fitnessData).toEqual(days.map((day) => ({ ...day, spO2: 97 })))
  expect(ranges).toEqual([
    [days[1]!.date, days[0]!.date],
    [days[2]!.date, days[2]!.date]
  ])
  wrapper.unmount()
})

it.each([
  ['plannedWorkouts', 'plannedWorkouts', 'planned'],
  ['fitnessData', 'wellness', 'compact'],
  ['fitnessData', 'wellness', 'complete']
])(
  'keeps the newer %s and %s count when the %s request arrives late',
  async (rows, count, slow) => {
    const pending = Promise.withResolvers<any[]>()
    let synced = false
    const current = [{ id: 'day', date: '2026-01-01', hrv: 80 }]
    vi.stubGlobal('$fetch', async (url: string, options?: any) => {
      if (url === '/api/workouts/count') return { count: 0 }
      if (url === '/api/nutrition') return { total: 0, nutrition: [] }
      if (url === '/api/events') return []
      const request =
        url === '/api/planned-workouts' ? 'planned' : options.query.compact ? 'compact' : 'complete'
      return !synced && request === slow ? pending.promise : current
    })
    const wrapper = await mountSuspended(DataPage, { shallow: true })
    await flushPromises()
    synced = true
    await mocks.onCompleted.get('ingest-all')!({})
    pending.resolve([
      { ...current[0], hrv: 40 },
      { id: 'old', date: '2025-12-30', hrv: 55 }
    ])
    await flushPromises()
    const page = wrapper.vm as any
    expect(page[rows]).toEqual(current)
    expect(page.dataSummary[count]).toBe(1)
    wrapper.unmount()
  }
)

it('refreshes the tables behind the new counts when a sync finishes', async () => {
  let synced = false
  const days = Array.from({ length: 15 }, (_, i) => ({
    id: String(i),
    date: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    hrv: 50
  }))
  vi.stubGlobal('$fetch', async (url: string) => {
    if (url === '/api/wellness') return synced ? days.slice(1) : days
    if (url === '/api/workouts/count') return { count: synced ? 1 : 0 }
    if (url === '/api/nutrition') return { total: 0, nutrition: [] }
    return synced ? [{ id: url }] : []
  })
  const wrapper = await mountSuspended(DataPage, { shallow: true })
  await flushPromises()
  const page = wrapper.vm as any
  page.fitnessPage = 2
  await page.fetchFitnessData()
  expect(page.fitnessData).toHaveLength(1)

  synced = true
  await mocks.onCompleted.get('ingest-all')!({})
  expect(page.dataSummary).toMatchObject({ workouts: 1, plannedWorkouts: 1, wellness: 14 })
  expect(page.recentWorkouts).toEqual([{ id: '/api/workouts' }])
  expect(page.plannedWorkouts).toEqual([{ id: '/api/planned-workouts' }])
  expect(page.events).toEqual([{ id: '/api/events' }])
  expect(page.fitnessPage).toBe(1)
  expect(page.fitnessData).toHaveLength(14)
  wrapper.unmount()
})

it.each([
  ['fetchRecentWorkouts', 'recentWorkouts'],
  ['fetchNutritionData', 'nutritionData']
])('keeps the latest analysis when %s finishes out of order', async (reload, rows) => {
  const fetch = vi.fn(async (url: string): Promise<any> => {
    if (url === '/api/workouts/count') return { count: 1 }
    if (url === '/api/nutrition') return { total: 1, nutrition: [] }
    return []
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(DataPage, { shallow: true })
  await flushPromises()
  const page = wrapper.vm as any
  const pending = Promise.withResolvers<any[]>()
  const response = (url: string, rows: any[]) =>
    url === '/api/nutrition' ? { total: 1, nutrition: rows } : rows
  const earlier = [{ aiAnalysisStatus: 'PROCESSING' }]
  const latest = [{ aiAnalysisStatus: 'COMPLETED' }]
  fetch.mockImplementation(async (url: string) => {
    if (url === '/api/workouts/count') return { count: 1 }
    return response(url, await pending.promise)
  })
  const slow = page[reload]()
  await flushPromises()
  fetch.mockImplementation(async (url: string) =>
    url === '/api/workouts/count' ? { count: 1 } : response(url, latest)
  )
  await page[reload]()
  pending.resolve(earlier)
  await slow
  expect(page[rows]).toEqual(latest)
  wrapper.unmount()
})

it('goes back to the loaded page after a failure, and offers the other one again', async () => {
  const fetch = vi.fn(async (url: string, _options?: any): Promise<any> => {
    if (url === '/api/nutrition') return { total: 28, nutrition: [{ id: 'page-1' }] }
    if (url === '/api/workouts/count') return { count: 0 }
    return []
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(DataPage, { shallow: true })
  await flushPromises()
  const page = wrapper.vm as any
  mocks.toast.mockClear()

  fetch.mockRejectedValueOnce(new Error('offline'))
  page.nutritionPage = 2
  await page.fetchNutritionData()

  expect(page.nutritionPage).toBe(1)
  expect(page.nutritionData).toEqual([{ id: 'page-1' }])
  mocks.toast.mock.lastCall![0].actions[0].onClick()
  await flushPromises()
  expect(page.nutritionPage).toBe(2)
  expect(fetch).toHaveBeenLastCalledWith('/api/nutrition', {
    query: { limit: 14, offset: 14, includeTotal: true }
  })

  // A finished sync reloads every list, also those of the imported workouts and events
  fetch.mockClear()
  await mocks.onCompleted.get('ingest-all')!({})
  const urls = fetch.mock.calls.map(([url]) => url)
  expect(urls).toEqual(
    expect.arrayContaining(['/api/workouts', '/api/planned-workouts', '/api/events'])
  )
  wrapper.unmount()
})

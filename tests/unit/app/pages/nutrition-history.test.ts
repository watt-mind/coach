// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import NutritionHistoryPage from '../../../../app/pages/nutrition/history.vue'

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  onCompleted: new Map<string, (run?: unknown) => Promise<void>>(),
  analyzeAll: {} as object,
  days: [] as object[]
}))
mockNuxtImport('useUserRunsState', () => () => ({
  runs: ref([]),
  onTaskCompleted: (task: string, run: (finished?: unknown) => Promise<void>) =>
    mocks.onCompleted.set(task, run),
  onTaskFailed: () => {}
}))
mockNuxtImport('useToast', () => () => ({ add: mocks.toast }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const mount = async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/nutrition/analyze-all') return mocks.analyzeAll
      return url === '/api/nutrition' ? { nutrition: mocks.days } : []
    })
  )
  const wrapper = await mountSuspended(NutritionHistoryPage, { shallow: true })
  await flushPromises()
  return wrapper.vm as any
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.days = []
})

it.each([
  [{ triggered: 0 }, false, 'analyze_all_nothing_new'],
  [{ triggered: 0, failed: 2 }, false, 'analyzing_failed_title'],
  [
    { triggered: 1, failed: 1, results: [{ queued: true, jobId: 'run-1' }] },
    true,
    'history_analysis_started_title'
  ]
])('answers a bulk analysis with %j', async (response, busy, title) => {
  mocks.analyzeAll = response
  const page = await mount()
  await page.analyzeAllNutrition()
  expect(page.analyzingNutrition).toBe(busy)
  // The menu on a phone starts no second batch either
  expect(page.mobileActions.at(-1).disabled).toBe(busy)
  expect(mocks.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title }))
})

it.each([
  [{ calories: null, carbs: 100, protein: 25 }, false],
  [{ calories: 0, carbs: 0, caloriesGoal: 2500 }, true]
])('with only the day %j is empty: %s', async (day, empty) => {
  mocks.days = [{ id: 'n1', date: '2026-05-01', ...day }]
  const page = await mount()
  expect(page.isEmpty).toBe(empty)
})

it('loads the whole history and counts the logged days only', async () => {
  const targets = Array.from({ length: 1000 }, (_, i) => ({
    id: `t${i}`,
    date: '2026-05-01',
    calories: null,
    caloriesGoal: 2500
  }))
  const oldest = { id: 'old', date: '2015-01-01', calories: 4000, overallScore: 7 }
  const offsets: number[] = []
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string, options?: any) => {
      if (url !== '/api/nutrition') return []
      const { offset, limit } = options.query
      offsets.push(offset)
      return { nutrition: [...targets, oldest].slice(offset, offset + limit) }
    })
  )
  const page = (await mountSuspended(NutritionHistoryPage, { shallow: true })).vm as any
  await flushPromises()

  expect(offsets).toEqual([0, 999])
  expect(page.totalNutrition).toBe(1)
  expect(page.avgCalories).toBe(4000)
  expect(page.avgScore).toBe(7)
})

it('keeps the newer history when an older reload answers last', async () => {
  const page = await mount()
  const answers: ((value: unknown) => void)[] = []
  vi.stubGlobal(
    '$fetch',
    vi.fn(() => new Promise((resolve) => answers.push(resolve)))
  )
  const older = page.fetchNutrition()
  const newer = page.fetchNutrition()
  const day = (id: string) => ({ nutrition: [{ id, date: '2026-05-01', calories: 2000 }] })

  answers[1]!(day('new'))
  await newer
  answers[0]!(day('old'))
  await older

  expect(page.allNutrition.map(({ id }: any) => id)).toEqual(['new'])
})

it('lists the recommendations from high to low priority', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string, options?: any) => {
      if (url === '/api/nutrition') return { nutrition: [] }
      if (url !== '/api/scores/explanation' || options.query.metric !== 'overall') return []
      const recommendations = ['low', 'high', 'medium'].map((priority) => ({ priority }))
      return { cached: true, analysis: { recommendations } }
    })
  )
  const page = (await mountSuspended(NutritionHistoryPage, { shallow: true })).vm as any
  await flushPromises()

  expect(page.allRecommendations.map((r: any) => r.priority)).toEqual(['high', 'medium', 'low'])
})

it('reloads the score trends when an analysis finishes', async () => {
  await mount()
  const requests = globalThis.$fetch as unknown as ReturnType<typeof vi.fn>
  requests.mockClear()
  await mocks.onCompleted.get('analyze-nutrition')!({})
  expect(requests).toHaveBeenCalledWith('/api/scores/nutrition-trends', { query: { days: 30 } })
})

it('goes back to the last page when the filtered days become fewer', async () => {
  mocks.days = Array.from({ length: 21 }, (_, i) => ({ id: `n${i}`, date: '2026-05-01' }))
  const page = await mount()
  page.filterAnalysis = 'NOT_STARTED'
  await flushPromises()
  page.currentPage = 2
  mocks.days = mocks.days.map((day, i) => (i ? day : { ...day, aiAnalysisStatus: 'COMPLETED' }))
  await page.fetchNutrition()
  await flushPromises()

  expect(page.currentPage).toBe(1)
  expect(page.paginatedNutrition).toHaveLength(20)
})

it('keeps days that hit the quota under their displayed Not started status', async () => {
  mocks.days = [
    { id: 'quota', date: '2026-05-01', aiAnalysisStatus: 'QUOTA_EXCEEDED' },
    { id: 'done', date: '2026-05-02', aiAnalysisStatus: 'COMPLETED' }
  ]
  const page = await mount()
  expect(page.getAnalysisStatusLabel('QUOTA_EXCEEDED')).toBe('analysis_not_started_label')
  page.filterAnalysis = 'NOT_STARTED'
  expect(page.filteredNutrition.map((day: any) => day.id)).toEqual(['quota'])
})

it('analyzes only the filtered days', async () => {
  mocks.analyzeAll = { triggered: 0 }
  mocks.days = [
    { id: 'over', date: '2026-05-01', calories: 3000, caloriesGoal: 2000 },
    { id: 'met', date: '2026-05-02', calories: 2000, caloriesGoal: 2000 }
  ]
  const page = await mount()
  const sentBody = () =>
    ((globalThis.$fetch as any).mock.calls as any[]).findLast(([url]) =>
      url.endsWith('/analyze-all')
    )[1].body

  await page.analyzeAllNutrition()
  expect(sentBody()).toBeUndefined()
  page.filterCalories = 'over'
  await page.analyzeAllNutrition()
  expect(sentBody()).toEqual({ nutritionIds: ['over'] })
})

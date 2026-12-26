// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import NutritionHistoryPage from '../../../../app/pages/nutrition/history.vue'

const mocks = vi.hoisted(() => ({ toast: vi.fn(), analyzeAll: {} as object, days: [] as object[] }))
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
  [{ triggered: 1, failed: 1 }, true, 'history_analysis_started_title']
])('answers a bulk analysis with %j', async (response, busy, title) => {
  mocks.analyzeAll = response
  const page = await mount()
  await page.analyzeAllNutrition()
  expect(page.analyzingNutrition).toBe(busy)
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

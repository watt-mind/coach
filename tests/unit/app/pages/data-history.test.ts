// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import DataPage from '../../../../app/pages/data.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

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

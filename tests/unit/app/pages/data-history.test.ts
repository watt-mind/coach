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
  const fetch = vi.fn(async (url: string, _options?: any): Promise<any> => {
    if (url === '/api/wellness') return wellness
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
  // One request for the whole wellness history
  const wellnessCalls = fetch.mock.calls.filter(([url]) => url === '/api/wellness')
  expect(wellnessCalls).toEqual([['/api/wellness', { query: { allTime: true } }]])
  wrapper.unmount()
})

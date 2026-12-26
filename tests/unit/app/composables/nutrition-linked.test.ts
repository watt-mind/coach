// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { expect, it, vi, afterEach } from 'vitest'
import { useNutritionDay } from '../../../../app/composables/useNutritionDay'
vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: vi.fn() }) }))
mockNuxtImport('useUserStore', () => () => ({}))
mockNuxtImport('useFormat', () => () => ({ timezone: { value: 'UTC' } }))
afterEach(() => vi.unstubAllGlobals())
it('leaves a plan done tomorrow off the fueling timeline', async () => {
  const date = '2026-12-23'
  const plan = { type: 'Ride', date, dateKey: date, source: 'planned' }
  vi.stubGlobal('$fetch', async () => ({ date, settings: {} }))
  const day = useNutritionDay(() => date, {
    fetchCalendar: async () => [
      plan,
      { ...plan, hasLinkedRecording: true, status: 'completed_plan' }
    ]
  })
  await day.load()
  expect(day.workouts.value).toEqual([plan])
})

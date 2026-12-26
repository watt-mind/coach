// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import FuelingTimelineSettingsModal from '../../../../../app/components/nutrition/FuelingTimelineSettingsModal.vue'
import NutritionDetailSettingsModal from '../../../../../app/components/nutrition/NutritionDetailSettingsModal.vue'
import NutritionHorizonSettingsModal from '../../../../../app/components/nutrition/NutritionHorizonSettingsModal.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) })
  }
})

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => vi.useRealTimers())

it.each([
  ['timeline', FuelingTimelineSettingsModal, { mergeWindows: false }],
  ['horizon', NutritionHorizonSettingsModal, { opacity: 0.5 }],
  ['detail', NutritionDetailSettingsModal, { opacity: 0.5 }]
])('saves only the %s settings, and only after a change', async (chart, component, change) => {
  const store = useUserStore()
  store.user = {
    dashboardSettings: { nutritionCharts: { timeline: { a: 1 }, horizon: { b: 2 } } }
  } as any
  const update = vi.spyOn(store, 'updateDashboardSettings').mockResolvedValue(undefined as any)
  const wrapper = await mountSuspended(component as any, {
    props: { open: false },
    global: { stubs: { UModal: true } }
  })

  await wrapper.setProps({ open: true })
  await vi.advanceTimersByTimeAsync(1000)
  expect(update).not.toHaveBeenCalled()

  Object.assign((wrapper.vm as any).$.setupState.settings, change)
  await vi.advanceTimersByTimeAsync(1000)
  expect(update).toHaveBeenCalledTimes(1)
  const { nutritionCharts } = update.mock.calls[0]![0]
  expect(Object.keys(nutritionCharts)).toEqual([chart])
  expect(nutritionCharts[chart]).toMatchObject(change)
})

// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import NutritionPage from '../../../../app/pages/nutrition/index.vue'

const mocks = vi.hoisted(() => ({
  date: '2026-07-21',
  dayId: null as null | (() => string),
  planRefresh: vi.fn()
}))

vi.mock('@tolgee/vue', () => {
  const t = (key: string) => key
  ;(t as any).value = t
  return {
    useTranslate: () => ({ t }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

mockNuxtImport('useFormat', () => () => ({
  formatDate: () => '',
  formatDateUTC: (date: Date) => date.toISOString().slice(0, 10),
  getUserLocalDate: () => new Date(`${mocks.date}T00:00:00Z`)
}))
mockNuxtImport('useNutritionDay', () => (id: () => string) => {
  mocks.dayId = id
  return {
    nutrition: ref(null),
    settings: ref(null),
    loading: ref(false),
    error: ref(null),
    timeline: ref([]),
    fuelState: ref(1),
    load: vi.fn(async () => {})
  }
})

const passthrough = (slot: string) =>
  defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h('div', slots[slot]?.())
  })

const mount = async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => null)
  )
  const wrapper = await mountSuspended(NutritionPage, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: passthrough('body'),
        UTabs: passthrough('plan'),
        ClientOnly: passthrough('default'),
        NutritionWeeklyPlanDashboard: defineComponent({
          name: 'NutritionWeeklyPlanDashboard',
          setup(_, { expose }) {
            expose({ refresh: mocks.planRefresh })
            return () => h('div')
          }
        })
      }
    }
  })
  await flushPromises()
  return wrapper
}

describe('nutrition page', () => {
  it('moves to the new day when the tab becomes visible again', async () => {
    mocks.date = '2026-07-21'
    const wrapper = await mount()
    expect(mocks.dayId!()).toBe('2026-07-21')

    mocks.date = '2026-07-22'
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    for (const state of ['hidden', 'visible'] as const) {
      visibility.mockReturnValue(state)
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      await flushPromises()
    }
    visibility.mockRestore()

    expect(mocks.dayId!()).toBe('2026-07-22')
    wrapper.unmount()
  })

  it('refreshes the week plan after a recommendation changed it', async () => {
    const wrapper = await mount()

    wrapper.findComponent({ name: 'NutritionMealRecommendationModal' }).vm.$emit('updated')
    await flushPromises()

    expect(mocks.planRefresh).toHaveBeenCalled()
    wrapper.unmount()
  })

  it("asks for meal ideas on the athlete's day, not the browser's", async () => {
    mocks.date = '2026-07-22'
    const wrapper = await mount()

    ;(wrapper.vm as any).openAiHelper({ type: 'PRE_WORKOUT', targetCarbs: 40 })
    await flushPromises()

    expect(wrapper.findComponent({ name: 'NutritionMealRecommendationModal' }).props('date')).toBe(
      '2026-07-22'
    )
    wrapper.unmount()
  })
})

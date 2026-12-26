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

const fetchMock = vi.fn(async (_url: string): Promise<unknown> => null)

const mount = async () => {
  fetchMock.mockReset().mockResolvedValue(null)
  vi.stubGlobal('$fetch', fetchMock)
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

  it('reloads today after the week plan changed a meal', async () => {
    const wrapper = await mount()
    fetchMock.mockClear()

    wrapper.findComponent({ name: 'NutritionWeeklyPlanDashboard' }).vm.$emit('plan-changed')
    await flushPromises()

    const urls = fetchMock.mock.calls.map(([url]) => url)
    expect(urls).toContain('/api/nutrition/upcoming-plan')
    expect(urls).toContain('/api/nutrition/active-feed')
    wrapper.unmount()
  })

  it('keeps the newer answer when an older one arrives late', async () => {
    const wrapper = await mount()
    const vm = wrapper.vm as any
    const answers: Array<(value: unknown) => void> = []
    fetchMock.mockImplementation((url) =>
      url === '/api/nutrition/upcoming-plan'
        ? new Promise((resolve) => answers.push(resolve))
        : Promise.resolve(null)
    )

    vm.refresh()
    vm.refresh()
    answers[1]!({ windows: [], days: [{ dateKey: 'new' }] })
    answers[0]!({ windows: [], days: [{ dateKey: 'old' }] })
    await flushPromises()

    expect(vm.upcomingPlan.days[0].dateKey).toBe('new')
    wrapper.unmount()
  })

  it('gives meal ideas for the next window the figures of its day', async () => {
    mocks.date = '2026-07-22'
    const wrapper = await mount()
    const vm = wrapper.vm as any
    vm.upcomingPlan = {
      days: [{ dateKey: '2026-07-22', totalCarbs: 228, plannedCarbs: 228 }]
    }

    vm.openAiHelper({
      type: 'DAILY_BASE',
      date: '2026-07-22',
      targetCarbs: 57,
      lockedMeal: { totals: { carbs: 57 } }
    })
    await flushPromises()

    expect(
      wrapper.findComponent({ name: 'NutritionMealRecommendationModal' }).props()
    ).toMatchObject({ dayTargetCarbs: 228, dayPlannedCarbs: 228, currentAssignedCarbs: 57 })
    wrapper.unmount()
  })

  it('does not call the planned carbs zero when the upcoming plan failed to load', async () => {
    const wrapper = await mount()
    const vm = wrapper.vm as any
    vm.upcomingPlan = null

    vm.openAiHelper({ type: 'DAILY_BASE', targetCarbs: 57 })
    await flushPromises()

    const modal = wrapper.findComponent({ name: 'NutritionMealRecommendationModal' })
    expect(modal.props('dayPlannedCarbs')).toBeUndefined()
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

// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import MonthlyComparisonCard from '../../../../app/components/dashboard/MonthlyComparisonCard.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' })),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
vi.mock('vue-chartjs', () => ({ Line: { name: 'Line', props: ['data'], template: '<div />' } }))

const { month } = vi.hoisted(() => ({ month: { last: 0 } }))
mockNuxtImport('usePageFetch', () => () => async (url: string) => {
  const day = (value: number) => ({
    cumulative: {
      1: { tss: value, duration: value, distance: value, elevation: value, count: value }
    },
    daily: {}
  })
  return url === '/api/stats/monthly-comparison'
    ? {
        todayDay: 1,
        currentMonth: { ...day(30), days: 28, plannedDaily: {}, plannedCumulative: {} },
        lastMonth: day(month.last)
      }
    : []
})

async function change(last: number) {
  month.last = last
  const wrapper = await mountSuspended(MonthlyComparisonCard)
  await flushPromises()
  const text = wrapper.findAll('dd')[2]!.text()
  wrapper.unmount()
  return text
}

it('shows a dash for the change against a month without training', async () => {
  expect(await change(0)).toBe('–')
  expect(await change(20)).toContain('50')
})

it('ends the projection and the plan with the month', async () => {
  useUserStore().user = {
    dashboardSettings: { monthlyComparison: { showProjection: true, showPlanned: true } }
  } as any
  const wrapper = await mountSuspended(MonthlyComparisonCard)
  const { datasets } = wrapper.findComponent({ name: 'Line' }).props('data')
  const line = (label: string) => datasets.find((dataset: any) => dataset.label === label).data
  expect(line('monthly_comparison_projected').slice(26)).toEqual([810, 840, null, null, null])
  expect(line('monthly_comparison_planned').slice(27)).toEqual([0, null, null, null])
})

it('stops the comparison line on the last day of February', async () => {
  const wrapper = await mountSuspended(MonthlyComparisonCard)
  const state = (wrapper.vm as any).$.setupState
  state.data.lastMonth.days = 28
  for (let day = 28; day <= 31; day++) {
    state.data.lastMonth.cumulative[day] = { tss: 50, duration: 50 }
  }
  state.data = { ...state.data }
  const last = state.chartData.datasets.find((line: any) => line.label === state.lastMonthName)
  expect(last.data.slice(27)).toEqual([50, null, null, null])
  wrapper.unmount()
})

it('renames both months when the dashboard refreshes in January', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-31T12:00Z'), toFake: ['Date'] })
  try {
    const wrapper = await mountSuspended(MonthlyComparisonCard)
    const state = (wrapper.vm as any).$.setupState
    expect(state.currentMonthName).toBe('December')
    vi.setSystemTime(new Date('2027-01-01T12:00Z'))
    state.data = { ...state.data, todayDay: 1 }
    expect(state.currentMonthName).toBe('January')
    expect(state.lastMonthName).toBe('December')
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})

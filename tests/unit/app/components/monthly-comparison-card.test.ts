// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import MonthlyComparisonCard from '../../../../app/components/dashboard/MonthlyComparisonCard.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' })),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
vi.mock('vue-chartjs', () => ({ Line: { template: '<div />' } }))

const { month } = vi.hoisted(() => ({ month: { last: 0 } }))
mockNuxtImport('useFetch', () => (url: string) => {
  const day = (value: number) => ({
    cumulative: {
      1: { tss: value, duration: value, distance: value, elevation: value, count: value }
    },
    daily: {}
  })
  return {
    data: ref(
      url === '/api/stats/monthly-comparison'
        ? { todayDay: 1, currentMonth: day(30), lastMonth: day(month.last) }
        : []
    ),
    pending: ref(false),
    error: ref(null),
    refresh: vi.fn()
  }
})

async function change(last: number) {
  month.last = last
  const wrapper = await mountSuspended(MonthlyComparisonCard)
  return wrapper.findAll('dd')[2]!.text()
}

it('shows a dash for the change against a month without training', async () => {
  expect(await change(0)).toBe('–')
  expect(await change(20)).toContain('50')
})

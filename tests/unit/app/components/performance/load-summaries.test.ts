// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import PerformanceVolume from '../../../../../app/components/performance/PerformanceVolume.vue'
import CalendarWeekSummary from '../../../../../app/components/activities/CalendarWeekSummary.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

mockNuxtImport('useFetch', () => async () => ({
  data: ref({
    period: { totalDuration: 0, totalDistance: 0, totalTSS: 0 },
    load: { chronicLoad: 8, workloadRatio: 0, hasEnoughHistory: true }
  })
}))

it('shows a load ratio of zero after a week off (CW-1431)', async () => {
  const wrapper = await mountSuspended(PerformanceVolume, {
    props: { period: 30 },
    global: { stubs: { UTooltip: true } }
  })
  await flushPromises()

  expect(wrapper.text()).toContain('highlights_low_load')
  expect(wrapper.text()).not.toContain('highlights_too_little_data')
})

it('counts a finished activity without a duration against the plan (CW-1431)', async () => {
  const wrapper = await mountSuspended(CalendarWeekSummary, {
    props: {
      weekNumber: 1,
      isCurrent: true,
      isPast: false,
      summary: {
        hasCompleted: true,
        duration: 0,
        tss: 40,
        targetDuration: 3600,
        targetTss: 80,
        ctl: null
      } as any
    },
    global: { mocks: { $t: ({ key }: { key: string }) => key } }
  })

  expect(wrapper.text()).toContain('40 / 80 TSS')
})

// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MetricDetailModal from '../../../../app/components/workouts/MetricDetailModal.vue'
import PerformanceBestsSummary from '../../../../app/components/performance/PerformanceBestsSummary.vue'

mockNuxtImport('useAuth', () => () => ({ data: ref({ user: { timezone: 'Asia/Tokyo' } }) }))
mockNuxtImport('useUserStore', () => () => ({ profile: {} }))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

describe('history dates of a Tokyo profile on a device in Los Angeles', () => {
  const zone = process.env.TZ
  beforeEach(() => {
    process.env.TZ = 'America/Los_Angeles'
  })
  afterEach(() => {
    process.env.TZ = zone
    vi.unstubAllGlobals()
  })

  it('shows the day of the profile zone and averages seven elapsed days', async () => {
    const points = [
      { date: '2026-03-09T16:00:00Z', value: 160 },
      // Within seven days, though the clocks of the device moved in between
      { date: '2026-03-03T16:30:00Z', value: 120 }
    ]
    vi.stubGlobal('$fetch', async () => ({
      activityType: 'Run',
      currentDate: '2026-03-10T16:00:00Z',
      points: points.map((point, i) => ({ ...point, workoutId: `w-${i}`, title: 'Before' })),
      periodPoints: points
    }))
    const wrapper = await mountSuspended(MetricDetailModal, {
      props: { modelValue: true, workoutId: 'w', value: '150 bpm', metricKey: 'Avg HR' },
      global: {
        stubs: { UModal: { template: '<div><slot name="body" /></div>' }, ClientOnly: true }
      }
    })
    await flushPromises()

    expect((wrapper.vm as any).avg7d).toBe(140)
    // 2026-03-09 16:00 UTC is March 10 in Tokyo
    expect(wrapper.text()).toContain('Mar 10, 2026')
  })

  it('dates a personal best in the profile zone', async () => {
    const wrapper = await mountSuspended(PerformanceBestsSummary, {
      props: {
        personalBests: [
          {
            id: '1',
            category: 'RUN',
            type: 'RUN_5K',
            value: 1200,
            unit: 's',
            date: '2025-05-01T20:00:00Z'
          }
        ]
      }
    })

    expect(wrapper.text()).toContain('May 2, 2025')
  })
})

// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import WeeklyZoneChart from '../../../../app/components/WeeklyZoneChart.vue'
import Card from '../../../../app/components/performance/PerformanceIntensityDistributionCard.vue'

mockNuxtImport('useFetch', () => () => ({
  data: ref({
    weeks: [{ powerZones: [0.5, 0.3, 0.2], hrZones: [0.2, 0.1, 0.7] }]
  })
}))
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({
    t: ref((key: string, params?: { share?: number }) => `[${key} ${params?.share ?? ''}]`)
  })
}))

describe('intensity distribution summary', () => {
  it('follows the measurement picked in the chart', async () => {
    const wrapper = await mountSuspended(Card, {
      props: { settings: {}, period: 12, periodOptions: [{ label: '12 weeks', value: 12 }] },
      global: { stubs: { UiFold: { template: '<div><slot /></div>' }, WeeklyZoneChart: true } }
    })
    const vm = wrapper.vm as any
    expect(vm.summary).toBe('[intensity_easy_share 80] · 12 weeks')

    wrapper.findComponent(WeeklyZoneChart).vm.$emit('update:type', 'hr')
    await nextTick()

    expect(vm.summary).toBe('[intensity_easy_share 30] · 12 weeks')
  })
})

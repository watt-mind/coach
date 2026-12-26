// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { computed } from 'vue'
import Chart from '../../../../app/components/fitness/HrvRhrDualChart.vue'
vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
it('includes earlier HRV readings outside the visible chart', async () => {
  const history = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(2026, 0, i + 1).toISOString(),
    hrv: i < 22 ? 60 : 40,
    restingHr: i < 22 ? null : 50
  }))
  const chart = await mountSuspended(Chart, {
    shallow: true,
    props: { wellnessData: history.slice(-7), history, loading: false } as any
  })
  expect((chart.vm as any).hrvRanges.at(-1).low).toBeCloseTo(45.82, 2)
  await chart.setProps({ history: history.slice(-5), wellnessData: history.slice(-5) } as any)
  expect((chart.vm as any).hrvRanges.at(-1)).toBeNull()
})

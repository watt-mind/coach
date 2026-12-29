// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { computed } from 'vue'
import { inBaselineWindow } from '../../../../app/utils/recovery-baseline'
import { useRecoveryReading } from '../../../../app/composables/useRecoveryReading'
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

it('classifies the latest reading against the same window as the recovery tile', async () => {
  // Yesterday is the latest reading, and the window holds days with and without one
  const today = new Date().setUTCHours(0, 0, 0, 0)
  const history = [31, 30, 20, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((ago) => ({
    date: new Date(today - ago * 86400000).toISOString(),
    hrv: ago > 9 ? 30 : ago > 1 ? 60 : 55,
    restingHr: 50
  }))
  const chart = await mountSuspended(Chart, {
    shallow: true,
    props: { wellnessData: history.slice(-7), history, loading: false } as any
  })
  const reading = useRecoveryReading(() => ({ wellness: history, baselineDays: 30, deviations: 1 }))
  expect((chart.vm as any).hrvRanges.at(-1)).toEqual(reading.usual.value)
})

it('keeps the days without readings, and what was logged in them (CW-1455)', async () => {
  const at = (day: number, values: object) => ({
    date: new Date(Date.UTC(2026, 0, day)).toISOString(),
    ...values
  })
  const data = [
    at(1, { hrv: 60, restingHr: 50 }),
    at(2, { hrv: 61, restingHr: 50 }),
    at(7, { hrv: 40 }),
    at(12, { hrv: 62, restingHr: 51 })
  ]
  const chart = await mountSuspended(Chart, {
    shallow: true,
    props: { wellnessData: data, loading: false } as any
  })
  const { chartDateKeys, hrvData, rhrData } = chart.vm as any
  expect(chartDateKeys).toHaveLength(12)
  const hrv = hrvData.datasets[1]
  expect(hrv.data).toEqual([60, 61, ...Array(4).fill(null), 40, ...Array(4).fill(null), 62])
  expect(rhrData.datasets[0].data[6]).toBeNull()
  // A reading that no line reaches has its own point; a long break is not drawn over
  expect(hrv.pointBackgroundColor[6]).not.toBe('transparent')
  expect(hrv.segment.borderColor({ p0DataIndex: 1, p1DataIndex: 6 })).toBe('transparent')
  expect(hrv.segment.borderColor({ p0DataIndex: 0, p1DataIndex: 1 })).toBeUndefined()
})

it('takes exactly the chosen number of calendar days as usual', async () => {
  const at = (day: number) => ({ date: new Date(Date.UTC(2026, 0, day)).toISOString(), hrv: 50 })
  const today = new Date(Date.UTC(2026, 0, 8))
  expect(inBaselineWindow([at(1), at(2), at(8)], today, 7)).toEqual([at(2), at(8)])
})

it('tells a night without a reading from one without sleep', async () => {
  const at = (day: number, values: object) => ({
    date: new Date(Date.UTC(2026, 0, day)).toISOString(),
    hrv: 50,
    ...values
  })
  const chart = await mountSuspended(Chart, {
    shallow: true,
    props: { wellnessData: [at(1, {}), at(2, { sleepHours: 0 })], loading: false } as any
  })
  expect((chart.vm as any).hrvData.datasets[0].data).toEqual([null, 0])
})

it('leaves room for a night of more than twelve hours', async () => {
  const chart = await mountSuspended(Chart, {
    shallow: true,
    props: {
      wellnessData: [{ date: '2026-01-01T00:00:00.000Z', hrv: 50, sleepHours: 16 }],
      loading: false
    } as any
  })
  const { y2 } = (chart.vm as any).hrvOptions.scales
  expect(y2.max).toBeUndefined()
  expect(y2.suggestedMax).toBe(12)
})

it('shows both years on HRV and resting heart rate labels across New Year', async () => {
  const wellnessData = ['2026-12-31', '2027-01-01'].map((date) => ({
    date,
    hrv: 60,
    restingHr: 50
  }))
  const chart = await mountSuspended(Chart, {
    shallow: true,
    props: { wellnessData, loading: false }
  })
  const { hrvData, rhrData } = chart.vm as any
  expect(hrvData.labels).toEqual(['Dec 31, 2026', 'Jan 1, 2027'])
  expect(rhrData.labels).toEqual(hrvData.labels)
})

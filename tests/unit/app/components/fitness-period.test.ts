// @vitest-environment nuxt
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime'
import { it, expect, vi } from 'vitest'
import { computed, ref, nextTick } from 'vue'
import Fitness from '../../../../app/pages/fitness/index.vue'
import { flushPromises } from '@vue/test-utils'
vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
mockNuxtImport('useFetch', () => () => ({ data: ref(null), pending: ref(false) }))
mockNuxtImport('useRecoveryContext', () => () => ({
  items: ref([]),
  activeToday: ref([]),
  refresh: vi.fn()
}))
const page = async () => {
  const requests: Array<(data: any[]) => void> = []
  vi.stubGlobal('$fetch', (url: string) =>
    url === '/api/wellness' ? new Promise((resolve) => requests.push(resolve)) : Promise.resolve([])
  )
  const wrapper = await mountSuspended(Fitness, { shallow: true })
  return { vm: wrapper.vm as any, requests }
}
it('compares descending HRV data with the oldest week', async () => {
  const { vm } = await page()
  const { endDate } = vm.getSelectedPeriodRange()
  vm.allWellness = Array.from({ length: 14 }, (_, i) => ({
    date: new Date(+endDate - i * 86400000).toISOString(),
    hrv: i < 7 ? 60 : 40
  }))
  expect(vm.hrvTrend).toBe(25)
})

it('shows a moved weight without a record in the chart, not in the table', async () => {
  const { vm } = await page()
  const { endDate } = vm.getSelectedPeriodRange()
  vm.allWellness = [{ id: null, date: endDate.toISOString(), weight: 70 }]
  expect(vm.chartDataByKey.weight.datasets[0].data).toEqual([70])
  expect(vm.tableWellness).toEqual([])
})

it('keeps the newest period when a slow request finishes last', async () => {
  const { vm, requests } = await page()
  vm.selectedPeriod = 90
  await nextTick()
  requests.at(-1)!([{ hrv: 60 }])
  await flushPromises()
  requests[0]!([{ hrv: 40 }])
  await flushPromises()
  expect(vm.allWellness[0].hrv).toBe(60)
})

it('counts both endpoints of the selected period', async () => {
  const { vm } = await page()
  vm.selectedPeriod = 7
  const { startDate, endDate } = vm.getSelectedPeriodRange()
  expect((+endDate - +startDate) / 86400000).toBe(6)
})

const day = (offset: number) => new Date(Date.UTC(2026, 4, 1 + offset)).toISOString()

it('takes the baseline from the first seven days, not the first seven readings', async () => {
  const { vm } = await page()
  const { startDate } = vm.getSelectedPeriodRange()
  const at = (offset: number, hrv: number) => ({
    date: new Date(+startDate + offset * 86400000).toISOString(),
    hrv
  })
  vm.allWellness = [at(20, 80), at(10, 80), at(1, 40), at(0, 40)]
  expect(vm.hrvTrend).toBe(50)
})

it('averages calendar days and keeps a recovery of 0%', async () => {
  const { vm } = await page()
  useUserStore().user = {
    dashboardSettings: { fitnessCharts: { recovery: { show7dAvg: true } } }
  } as any
  vm.selectedPeriod = 3650
  vm.allWellness = [
    { date: day(19), recoveryScore: 80 },
    { date: day(0), recoveryScore: 20 },
    { date: day(20), recoveryScore: 0 }
  ]
  const [readings, average] = vm.chartDataByKey.recovery.datasets
  expect(readings.data).toEqual([20, 80, 0])
  expect(average.data).toEqual([20, 80, 40])
  vm.filterRecovery = 'poor'
  expect(vm.tableWellness.map((w: any) => w.recoveryScore)).toEqual([20, 0])
})

it('reads the days before the period for averages and readiness', async () => {
  const { vm } = await page()
  useUserStore().user = {
    dashboardSettings: { fitnessCharts: { hrv: { show7dAvg: true } } }
  } as any
  vm.selectedPeriod = 7
  const { startDate } = vm.getSelectedPeriodRange()
  const at = (offset: number, hrv: number) => ({
    date: new Date(+startDate + offset * 86400000).toISOString(),
    hrv,
    restingHr: 50
  })
  vm.allWellness = [at(0, 30), ...Array.from({ length: 29 }, (_, i) => at(-1 - i, 60))]
  const { hrv, readinessEstimate } = vm.chartDataByKey
  expect(readinessEstimate.labels).toHaveLength(1)
  expect(readinessEstimate.datasets[0].data).toEqual([0])
  expect(hrv.datasets[0].data).toEqual([30])
  expect(hrv.datasets[1].data).toEqual([(6 * 60 + 30) / 7])
})

it('gives no readiness estimate against fewer than seven readings (CW-1455)', async () => {
  const { vm } = await page()
  vm.selectedPeriod = 30
  const { endDate } = vm.getSelectedPeriodRange()
  vm.allWellness = Array.from({ length: 7 }, (_, i) => ({
    date: new Date(+endDate - (6 - i) * 86400000).toISOString(),
    hrv: 60,
    restingHr: 50
  }))
  expect(vm.chartDataByKey.readinessEstimate.datasets[0].data).toEqual([
    null,
    null,
    null,
    null,
    null,
    null,
    50
  ])
})

it('asks for the days that the averages of readiness read', async () => {
  const queries: any[] = []
  vi.stubGlobal('$fetch', async (url: string, options?: any) => {
    if (url === '/api/wellness') queries.push(options.query)
    return []
  })
  const vm = (await mountSuspended(Fitness, { shallow: true })).vm as any
  vm.selectedPeriod = 7
  await nextTick()
  await flushPromises()

  const { startDate } = vm.getSelectedPeriodRange()
  // 29 days of estimates, each against 29 days of its own
  const days = (+startDate - Date.parse(queries.at(-1).startDate)) / 86400000
  expect(days).toBeGreaterThanOrEqual(58)
})

it('leaves days without a readiness estimate out of the 30-day average', async () => {
  const { vm } = await page()
  useUserStore().user = {
    dashboardSettings: { fitnessCharts: { readinessEstimate: { show30dAvg: true } } }
  } as any
  vm.selectedPeriod = 30
  const { endDate } = vm.getSelectedPeriodRange()
  vm.allWellness = Array.from({ length: 8 }, (_, i) => ({
    date: new Date(+endDate - (7 - i) * 86400000).toISOString(),
    hrv: 60,
    restingHr: 50
  }))
  const average = vm.chartDataByKey.readinessEstimate.datasets[1].data
  expect(average).toEqual([null, null, null, null, null, null, 50, 50])
})

it('asks for the whole wellness history for all time', async () => {
  const queries: any[] = []
  vi.stubGlobal('$fetch', async (url: string, options?: any) => {
    if (url === '/api/wellness') queries.push(options.query)
    return []
  })
  const vm = (await mountSuspended(Fitness, { shallow: true })).vm as any
  vm.selectedPeriod = 3650
  await nextTick()
  await flushPromises()

  expect(queries.at(-1)).toMatchObject({ allTime: true })
  expect(queries.at(-1)).not.toHaveProperty('startDate')
  expect(+vm.getSelectedPeriodRange().startDate).toBe(0)
})

it('distinguishes the same calendar date in different years on fitness charts', async () => {
  const { vm } = await page()
  vm.selectedPeriod = 3650
  vm.allWellness = [
    { date: '2025-01-01', weight: 74 },
    { date: '2026-01-01', weight: 72 }
  ]
  expect(vm.chartDataByKey.weight.labels).toEqual(['Jan 1, 2025', 'Jan 1, 2026'])
})

it('draws the median of the shown readings', async () => {
  const { vm } = await page()
  useUserStore().user = {
    dashboardSettings: { fitnessCharts: { sleep: { showMedian: true } } }
  } as any
  vm.selectedPeriod = 3650
  vm.allWellness = [6, 7, 10].map((sleepHours, i) => ({ date: day(i), sleepHours }))
  const median = vm.chartDataByKey.sleep.datasets.at(-1)
  expect(median.label).toBe('overview_median')
  expect(median.data).toEqual([7, 7, 7])
})

it('applies the overlays and the axis minimum to both blood pressure readings', async () => {
  const { vm } = await page()
  useUserStore().user = {
    dashboardSettings: {
      fitnessCharts: {
        bp: {
          show7dAvg: true,
          show30dAvg: true,
          showStdDev: true,
          yScale: 'fixed',
          yMin: 50,
          showTarget: true,
          targetValue: 115
        }
      }
    }
  } as any
  vm.selectedPeriod = 3650
  vm.allWellness = [
    { date: day(0), systolic: 120, diastolic: 80 },
    { date: day(1), systolic: 130, diastolic: 90 }
  ]
  const { datasets } = vm.chartDataByKey.bp
  const last = (label: string) => datasets.find((d: any) => d.label === label).data.at(-1)
  expect(last('overview_systolic: overview_avg_7d')).toBe(125)
  expect(last('overview_diastolic: overview_avg_7d')).toBe(85)
  expect(last('overview_diastolic: overview_avg_30d')).toBe(85)
  expect(last('overview_systolic: overview_range_upper')).toBe(130)
  expect(datasets.filter((d: any) => d.label === 'overview_target')).toHaveLength(1)
  expect(vm.chartOptionsByKey.bp.scales.y.min).toBe(50)
})

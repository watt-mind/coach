// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import FTPEvolutionChart from '../../../../app/components/FTPEvolutionChart.vue'
import PMCChart from '../../../../app/components/PMCChart.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

afterEach(() => vi.unstubAllGlobals())

const estimate = (monthKey: string, estimatedFtp: number) => ({ monthKey, estimatedFtp })
const answer = (configured: any[], estimatedData: any[], currentFTP: number | null = null) => ({
  data: configured,
  estimatedData,
  summary: { currentFTP, startingFTP: null, peakFTP: null },
  context: {},
  freshness: { state: 'unknown' }
})

it('puts the months of both FTP series in one order', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () =>
      answer(
        [
          { monthKey: '2026-01', ftp: 250 },
          { monthKey: '2026-03', ftp: 260 }
        ],
        [estimate('2026-02', 240), estimate('2026-03', 245)],
        260
      )
    )
  )
  const wrapper = await mountSuspended(FTPEvolutionChart, { shallow: true })
  await flushPromises()

  const { datasets } = (wrapper.vm as any).chartData
  expect(datasets[0].data).toEqual([250, null, 260])
  expect(datasets[1].data).toEqual([null, 240, 245])
  wrapper.unmount()
})

it('shows the estimates of an athlete without a set FTP', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => answer([], [estimate('2026-02', 240)]))
  )
  const wrapper = await mountSuspended(FTPEvolutionChart, { shallow: true })
  await flushPromises()

  expect(wrapper.text()).toContain('ftp_not_set')
  expect(wrapper.text()).not.toContain('ftp_no_data')
  expect((wrapper.vm as any).chartData.datasets[1].data).toEqual([240])
  wrapper.unmount()
})

it.each([
  ['FTP', FTPEvolutionChart, '/api/performance/ftp-evolution', { months: 3 }, 'ftpData'],
  ['load', PMCChart, '/api/performance/pmc', { days: 30 }, 'pmcData']
])(
  'keeps the newest %s answer when an older one arrives late',
  async (_, chart, url, next, key) => {
    const waiting: ((value: unknown) => void)[] = []
    vi.stubGlobal(
      '$fetch',
      vi.fn((requested: string) =>
        requested === url
          ? new Promise((resolve) => waiting.push(resolve))
          : Promise.resolve([] as any)
      )
    )
    const wrapper = await mountSuspended(chart as any, { shallow: true })
    await wrapper.setProps(next)
    const [older, newer] = waiting.slice(-2)

    newer!({ ...answer([], []), summary: { currentFTP: 2 } })
    await flushPromises()
    older!({ ...answer([], []), summary: { currentFTP: 1 } })
    await flushPromises()

    expect((wrapper.vm as any)[key].summary.currentFTP).toBe(2)
    wrapper.unmount()
  }
)

it('identifies years on both training load and form charts', async () => {
  const data = ['2026-12-31', '2027-01-01'].map((date) => ({ date, ctl: 50, atl: 40, tsb: 10 }))
  vi.stubGlobal('$fetch', async (url: string) =>
    url === '/api/performance/pmc' ? { data, summary: {} } : []
  )
  const wrapper = await mountSuspended(PMCChart, { shallow: true })
  await flushPromises()
  const { loadData, formData } = (wrapper.vm as any).$.setupState
  expect(loadData.labels).toEqual(['Dec 31, 2026', 'Jan 1, 2027'])
  expect(formData.labels).toEqual(loadData.labels)
  wrapper.unmount()
})

it('counts the first day of the period in the change of the loads', async () => {
  const data = [{ date: '2027-01-01', ctl: 2, atl: 12, tsb: -10 }]
  vi.stubGlobal('$fetch', async (url: string) =>
    url === '/api/performance/pmc' ? { data, summary: { startCTL: 0, startATL: 1 } } : []
  )
  const wrapper = await mountSuspended(PMCChart, { shallow: true })
  await flushPromises()
  const { ctlChange, atlChange } = (wrapper.vm as any).$.setupState
  expect([ctlChange, atlChange]).toEqual([2, 11])
  wrapper.unmount()
})

it('draws the FTP as bars when asked, and claims no trend without history', async () => {
  vi.stubGlobal('$fetch', async () => answer([{ monthKey: '2027-01', ftp: 250 }], [], 250))
  const wrapper = await mountSuspended(FTPEvolutionChart, {
    shallow: true,
    props: { settings: { type: 'bar' } }
  })
  await flushPromises()

  expect(wrapper.text()).toContain('ftp_statement_no_history')
  const { isBar, chartOptions } = (wrapper.vm as any).$.setupState
  expect(isBar).toBe(true)
  expect(chartOptions.scales.y.beginAtZero).toBe(true)
  wrapper.unmount()
})

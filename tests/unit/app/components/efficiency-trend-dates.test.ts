// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import EfficiencyTrendChart from '../../../../app/components/EfficiencyTrendChart.vue'

mockNuxtImport('useAuth', () => () => ({
  data: { value: { user: { timezone: 'Pacific/Auckland' } } }
}))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: { value: (key: string) => key } }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it('labels a tick on the same local day as its workout', async () => {
  const date = '2026-12-31T11:30Z'
  const wrapper = await mountSuspended(EfficiencyTrendChart, {
    props: { loading: false, trends: [{ date, efficiencyFactor: 1.1 }] },
    shallow: true
  })
  const { chartOptions } = (wrapper.vm as any).$.setupState
  expect(chartOptions.scales.x.ticks.callback(Date.parse(date))).toBe('Jan 1')
  wrapper.unmount()
})

it('shows a single effort even when points along a line are turned off', async () => {
  const effort = { date: '2026-03-01', efficiencyFactor: 1.1 }
  const wrapper = await mountSuspended(EfficiencyTrendChart, {
    props: { loading: false, trends: [effort], settings: { showPoints: false } },
    shallow: true
  })
  const radius = () => (wrapper.vm as any).chartData.datasets[0].pointRadius({})
  expect(radius()).toBeGreaterThan(0)
  await wrapper.setProps({ trends: [effort, { ...effort, date: '2026-03-02' }] })
  expect(radius()).toBe(0)
  wrapper.unmount()
})

it('checks the full timestamps when both UTC dates are the same', async () => {
  const dates = ['2026-12-31T10:30Z', '2026-12-31T11:30Z']
  const trends = dates.map((timestamp) => ({
    date: '2026-12-31',
    timestamp,
    efficiencyFactor: 1.1
  }))
  const wrapper = await mountSuspended(EfficiencyTrendChart, {
    props: { loading: false, trends },
    shallow: true
  })
  const { callback } = (wrapper.vm as any).chartOptions.scales.x.ticks
  expect(dates.map((date) => callback(Date.parse(date)))).toEqual(['Dec 31, 2026', 'Jan 1, 2027'])
  wrapper.unmount()
})

it('uses the year of the local workout on a cross-year axis', async () => {
  const dates = ['2026-12-31T10:30Z', '2026-12-31T11:30Z']
  const trends = dates.map((date) => ({ date, efficiencyFactor: 1.1 }))
  const wrapper = await mountSuspended(EfficiencyTrendChart, {
    props: { loading: false, trends },
    shallow: true
  })
  const { callback } = (wrapper.vm as any).chartOptions.scales.x.ticks
  expect(dates.map((date) => callback(Date.parse(date)))).toEqual(['Dec 31, 2026', 'Jan 1, 2027'])
})

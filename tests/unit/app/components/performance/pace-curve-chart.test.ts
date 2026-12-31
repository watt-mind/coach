// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'

import PaceCurveChart from '../../../../../app/components/performance/PaceCurveChart.vue'

vi.mock('vue-chartjs', () => ({
  Line: defineComponent({ name: 'Line', props: ['data', 'options'], template: '<canvas />' })
}))
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) })
}))
enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

const point = (distance: number, seconds: number) => ({
  distance,
  seconds,
  bestDate: '2026-12-01T10:00:00Z',
  lastValidatingDate: '2026-12-01T10:00:00Z',
  freshnessState: 'fresh'
})

async function mountWith(answer: () => Promise<unknown>) {
  vi.stubGlobal('$fetch', vi.fn(answer))
  const wrapper = await mountSuspended(PaceCurveChart, { props: { days: 90, sport: 'all' } })
  await flushPromises()
  return wrapper
}

it('draws the pace with a gap where the period has no effort, and compares the times', async () => {
  const wrapper = await mountWith(async () => ({
    current: [point(5000, 1320)],
    allTime: [point(5000, 1250), point(21097, 6300)]
  }))
  const { data, options } = wrapper.findComponent({ name: 'Line' }).props() as any

  expect(data.labels).toEqual(['5 km', '21.1 km'])
  expect(data.datasets[0].data).toEqual([264, null])
  expect(data.datasets[1].data[0]).toBe(250)
  expect(options.scales.y.ticks.callback(250)).toBe('4:10/km')
  expect(options.scales.y.ticks.stepSize).toBe(10)
  expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td').map((c) => c.text()))).toEqual([
    ['–', '22:00', '–', '–'],
    ['–', '20:50', '–', '1:45:00'],
    ['–', '+1:10', '–', '–']
  ])
})

it('says so when there are no runs, and offers a retry after a failure', async () => {
  const empty = await mountWith(async () => ({ current: [], allTime: [] }))
  expect(empty.text()).toContain('[pace_curve_empty]')
  // Another visit: what was loaded once would stay on the screen after a failure
  empty.unmount()
  useNuxtApp().runWithContext(clearPageState)

  vi.spyOn(console, 'error').mockImplementation(() => {})
  const failed = await mountWith(async () => {
    throw new Error('offline')
  })
  expect(failed.text()).toContain('[pace_curve_load_failed]')
  expect(failed.find('button').exists()).toBe(true)
})

it('shows the pace per mile to athletes who read miles', async () => {
  useUserStore().profile = { distanceUnits: 'Miles' } as any
  const wrapper = await mountWith(async () => ({ current: [], allTime: [point(5000, 1250)] }))
  const { data, options } = wrapper.findComponent({ name: 'Line' }).props() as any
  expect(options.scales.y.ticks.callback(data.datasets[1].data[0])).toBe('6:42/mi')
  useUserStore().profile = null
})

// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { defineComponent, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import WeeklyZoneChart from '../../../../app/components/WeeklyZoneChart.vue'

const state = vi.hoisted(() => ({
  calls: 0,
  power: 0,
  hr: 0,
  hrLabels: ['Z1'],
  powerLabels: ['Z1']
}))

mockNuxtImport('useFetch', () => () => {
  state.calls++
  return {
    data: ref({
      weeks: [
        {
          weekStart: '2026-12-14',
          powerZones: state.powerLabels.map((_, i) =>
            i === state.powerLabels.length - 1 ? state.power : 0
          ),
          hrZones: [state.hr],
          totalDuration: 1
        }
      ],
      zoneLabels: { power: state.powerLabels, hr: state.hrLabels }
    }),
    pending: ref(false),
    refresh: vi.fn()
  }
})
vi.mock('vue-chartjs', () => ({
  Bar: defineComponent({ name: 'Bar', props: ['data'], template: '<canvas />' })
}))
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) })
}))

const mount = () => mountSuspended(WeeklyZoneChart)

describe('weekly zone chart without data (CW-595)', () => {
  beforeEach(() => {
    state.power = 0
    state.hr = 0
    state.hrLabels = ['Z1']
    state.powerLabels = ['Z1']
  })

  it('explains an empty period instead of drawing blank axes', async () => {
    const wrapper = await mount()

    expect(wrapper.text()).toContain('[zone_chart_empty]')
    expect(wrapper.findComponent({ name: 'Bar' }).exists()).toBe(false)
  })

  it('opens on heart rate when no power was recorded', async () => {
    state.hr = 2.5
    const wrapper = await mount()
    const bar = wrapper.findComponent({ name: 'Bar' })

    expect(bar.props('data').datasets[0].data).toEqual([2.5])
  })

  it('asks for a threshold when heart rate zones are not set', async () => {
    state.hrLabels = []
    expect((await mount()).text()).toContain('[zone_chart_hr_zones_missing]')

    state.power = 1
    const wrapper = await mount()
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '[chart_heart_rate]')!
      .trigger('mousedown', { button: 0 })

    expect(wrapper.text()).toContain('[zone_chart_hr_zones_missing]')
    expect(wrapper.text()).not.toContain('[zone_chart_no_hr]')
  })

  it('asks for an FTP when power zones are not set', async () => {
    state.powerLabels = []
    expect((await mount()).text()).toContain('[zone_chart_power_zones_missing]')
  })

  it('says so when the chosen metric has no recordings', async () => {
    state.hr = 2.5
    const wrapper = await mount()

    await wrapper
      .findAll('button')
      .find((button) => button.text() === '[chart_power]')!
      .trigger('mousedown', { button: 0 })

    expect(wrapper.text()).toContain('[zone_chart_no_power]')
  })
})

it('renders parent data without fetching its own copy', async () => {
  const calls = state.calls
  const wrapper = await mountSuspended(WeeklyZoneChart, {
    props: {
      source: {
        data: {
          weeks: [{ weekStart: '2026-12-14', powerZones: [3], hrZones: [1], totalDuration: 3 }],
          zoneLabels: { power: ['Z1'], hr: ['Z1'] }
        },
        pending: false
      }
    }
  })
  expect(state.calls).toBe(calls)
  expect(wrapper.findComponent({ name: 'Bar' }).props('data').datasets[0].data).toEqual([3])
})

describe('weekly zone chart with nine zones', () => {
  it('draws the ninth zone too', async () => {
    state.power = 1
    state.powerLabels = Array.from({ length: 9 }, (_, i) => `Z${i + 1}`)
    const wrapper = await mount()

    const { datasets } = wrapper.findComponent({ name: 'Bar' }).props('data')
    expect(datasets.at(-1)).toMatchObject({ label: 'Z9', data: [1] })
    expect(datasets.at(-1).backgroundColor).toBeTruthy()
  })
})

it('distinguishes weeks of different years in the all-time chart', async () => {
  const weeks = ['2026-12-28', '2027-01-04'].map((weekStart) => ({
    weekStart,
    powerZones: [1],
    hrZones: [0],
    totalDuration: 1
  }))
  const wrapper = await mountSuspended(WeeklyZoneChart, {
    props: {
      source: { data: { weeks, zoneLabels: { power: ['Z1'], hr: [] } }, pending: false }
    }
  })
  expect(wrapper.findComponent({ name: 'Bar' }).props('data').labels).toEqual([
    'Dec 28, 2026',
    'Jan 4, 2027'
  ])
})

it('keeps long week labels horizontal on narrow screens', async () => {
  const wrapper = await mount()
  expect((wrapper.vm as any).chartOptions.scales.x.ticks.maxRotation).toBe(0)
})

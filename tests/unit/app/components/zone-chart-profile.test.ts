// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import ZoneChart from '../../../../app/components/ZoneChart.vue'

vi.mock('vue-chartjs', () => ({
  Bar: defineComponent({ name: 'Bar', props: ['data'], template: '<canvas />' })
}))
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) })
}))

const profile = {
  sportSettings: [
    { isDefault: true, types: [], hrZones: [{ name: 'General', min: 0, max: 220 }] },
    { isDefault: false, types: ['NordicSki'], hrZones: [{ name: 'Nordic', min: 0, max: 220 }] }
  ]
}

describe('zone chart of an older Ski workout (CW-1189)', () => {
  it('uses the zones of the ski profile', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn(async () => ({ profile }))
    )
    const wrapper = await mountSuspended(ZoneChart, {
      props: {
        workoutId: 'w1',
        activityType: 'Ski',
        streamData: { time: [0, 1], heartrate: [120, 121] }
      }
    })
    await flushPromises()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Nordic'))
  })
})

describe('zone times of the zone chart', () => {
  const open = async (streamData: Record<string, unknown>) => {
    vi.stubGlobal(
      '$fetch',
      vi.fn(async () => ({ profile }))
    )
    const wrapper = await mountSuspended(ZoneChart, {
      props: { workoutId: 'w1', activityType: 'Ride', streamData }
    })
    await flushPromises()
    return wrapper.vm as any
  }

  it('counts the readings in the zones shown, not in those of the stored times', async () => {
    const vm = await open({ time: [0, 1], heartrate: [120, 121], hrZoneTimes: [3600] })

    await vi.waitFor(() => expect(vm.timeInZones).toEqual([2]))
  })

  it("keeps the server's zone times without readings", async () => {
    const vm = await open({ hrZoneTimes: [3600] })

    await vi.waitFor(() => expect(vm.timeInZones).toEqual([3600]))
    expect(vm.totalTime).toBe(3600)
  })

  it('counts each reading for the seconds it covers, as the analysis does', async () => {
    const vm = await open({ time: [0, 1, 2, 7, 12], heartrate: [120, 120, 120, 120, 120] })

    await vi.waitFor(() => expect(vm.totalTime).toBe(17))
  })

  it('sums every sample and skips pauses without them', async () => {
    const vm = await open({ time: [0, 1, 2, 600, 601], heartrate: [120, 120, 120, 120, 120] })

    await vi.waitFor(() => expect(vm.timeInZones).toEqual([5]))
    expect(vm.totalTime).toBe(5)
  })
})

it('honours the strict trail target when runs supply the missing pace', async () => {
  const sportSettings = [
    { types: ['Run'], thresholdPace: 3.5 },
    {
      types: ['TrailRun'],
      maxHr: 195,
      hrZones: [{ name: 'Trail', min: 125, max: 140 }],
      targetPolicy: { primaryMetric: 'heartRate', strictPrimary: true },
      loadPreference: 'POWER_HR'
    }
  ]
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({ profile: { sportSettings } }))
  )
  const wrapper = await mountSuspended(ZoneChart, {
    props: {
      workoutId: 'w1',
      activityType: 'TrailRun',
      streamData: { time: [0, 1], heartrate: [130, 131], watts: [180, 190] }
    }
  })
  await flushPromises()
  await vi.waitFor(() => expect((wrapper.vm as any).selectedZoneType).toBe('hr'))
  expect(wrapper.text()).toContain('Trail')
})

describe('power zones of a run', () => {
  const zones = (name: string) => [{ name, min: 0, max: 2000 }]
  const open = async (own: object[], streams: object) => {
    const general = {
      isDefault: true,
      types: [],
      hrZones: zones('Beats'),
      powerZones: zones('Bike')
    }
    vi.stubGlobal(
      '$fetch',
      vi.fn(async () => ({ profile: { sportSettings: [general, ...own] } }))
    )
    const wrapper = await mountSuspended(ZoneChart, {
      props: { workoutId: 'w1', activityType: 'Run', streamData: { time: [0, 1], ...streams } }
    })
    await flushPromises()
    return wrapper.vm as any
  }
  const power = { watts: [250, 250] }

  it('are those of running, never those of cycling', async () => {
    const own = [{ types: ['Run'], ftp: 300, powerZones: zones('Run') }]
    await vi.waitFor(async () => {
      expect((await open(own, power)).currentZones).toEqual(zones('Run'))
    })
    const vm = await open([], { ...power, heartrate: [150, 150] })
    expect(vm.hasPowerData).toBe(false)
    expect(vm.currentZones).toEqual(zones('Beats'))
  })

  it('leaves the chart empty without a heart rate either', async () => {
    expect((await open([], power)).hasZoneData).toBe(false)
  })
})

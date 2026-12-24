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

// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import MiniZoneChart from '../../../../app/components/MiniZoneChart.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))

const zones = [
  { name: 'Easy', min: 0, max: 140 },
  { name: 'Hard', min: 141, max: 220 }
]
const label = async (streamData: Record<string, unknown>) => {
  const wrapper = await mountSuspended(MiniZoneChart, {
    props: { workoutId: 'w1', autoLoad: false, streamData, userZones: { hrZones: zones } },
    global: { stubs: { UTooltip: { template: '<div><slot /></div>' } } }
  })
  return wrapper.find('[role="img"]').attributes('aria-label')
}

describe('mini zone chart', () => {
  it("shows the server's times, which count every sample", async () => {
    expect(await label({ heartrate: [120, 160], hrZoneTimes: [75, 25] })).toMatch(
      /Easy: 75(\.0)?%.*Hard: 25(\.0)?%/
    )
  })

  it('leaves out sensor gaps', async () => {
    expect(await label({ heartrate: [0, 0, 160] })).toMatch(/^Hard: 100/)
  })

  it('shows heart rate for a sport without power zones of its own', async () => {
    const run = { watts: [250, 250], powerZoneTimes: [], heartrate: [120, 120] }
    expect(await label(run)).toMatch(/^Easy: 100.*zone_suffix_hr/)
  })
})

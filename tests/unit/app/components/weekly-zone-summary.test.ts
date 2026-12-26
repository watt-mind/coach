// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { it, expect, vi } from 'vitest'
import WeeklyZoneSummary from '../../../../app/components/WeeklyZoneSummary.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it('shows power when the heart rate channel only holds zeros', async () => {
  const summary = await mountSuspended(WeeklyZoneSummary, {
    props: {
      workoutIds: ['a'],
      userZones: {
        hrZones: [{ name: 'Aerobic', min: 90, max: 150 }],
        powerZones: [{ name: 'Easy', min: 0, max: 300 }]
      },
      streams: [{ time: [0, 600], heartrate: [0, 0], watts: [200, 200] }]
    },
    global: { stubs: { UTooltip: { template: '<div><slot /></div>' } } }
  })
  await flushPromises()

  expect(summary.text()).toContain('zone_summary_title')
  expect(summary.html()).toContain('width')
})

// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import WeeklyZoneSummary from '../../../../app/components/ui/WeeklyZoneSummary.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const mount = (props: any) =>
  mountSuspended(WeeklyZoneSummary, {
    props,
    global: {
      stubs: { UTooltip: { template: '<div><slot /></div>' }, UButton: { template: '<button />' } }
    }
  })

it('offers to generate only where there is something to generate', async () => {
  expect((await mount({ workouts: [] })).find('button').exists()).toBe(true)
  expect((await mount({ workouts: [], canGenerate: false })).find('button').exists()).toBe(false)
})

it('shows an effort under a minute in seconds', async () => {
  const workout = {
    type: 'Ride',
    structuredWorkout: { steps: [{ durationSeconds: 45, power: { value: 1.1 } }] }
  }
  const summary = await mount({ workouts: [workout] })
  expect(summary.text()).toContain('45s')
  expect(summary.text()).not.toContain('0m')
})

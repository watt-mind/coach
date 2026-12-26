// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { it, expect, vi } from 'vitest'
import WeeklyZoneDetailModal from '../../../../app/components/WeeklyZoneDetailModal.vue'
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
const openWeek = () =>
  mountSuspended(WeeklyZoneDetailModal, {
    props: {
      modelValue: true,
      streams: [],
      streamsLoading: true,
      weekData: {
        weekNumber: 1,
        completedWorkouts: 1,
        totalDuration: 46800,
        totalDistance: 0,
        totalTSS: 0,
        workoutIds: ['a'],
        activities: [{ id: 'a', type: 'Ride' }]
      },
      userZones: { powerZones: [{ name: 'Easy', min: 0, max: 300 }], hrZones: [] }
    },
    global: {
      stubs: {
        UModal: { template: '<div><slot name="body" /></div>' },
        UTooltip: true,
        UiSportIcon: true
      }
    }
  })
it('waits for the open week and replaces the loading state with the delivered zone times', async () => {
  const modal = await openWeek()
  expect(modal.text()).not.toContain('Easy')
  await modal.setProps({
    streamsLoading: false,
    streams: [{ workoutId: 'a', powerZoneTimes: [1200] }]
  })
  expect(modal.text()).toContain('Easy')
  expect(modal.text()).toContain('20m')
})

it('counts sampled coverage over five minutes for power and heart rate', async () => {
  const modal = await openWeek()
  const data = { workoutId: 'a', time: [0, 600], sampleSeconds: [600, 600] }
  await modal.setProps({ streamsLoading: false, streams: [{ ...data, watts: [200, 200] }] })
  expect(modal.text()).toContain('20m')
  await modal.setProps({
    streams: [{ ...data, heartrate: [120, 120] }],
    userZones: { hrZones: [{ name: 'Aerobic', min: 90, max: 150 }], powerZones: [] }
  })
  expect(modal.text()).toContain('Aerobic')
  expect(modal.text()).toContain('20m')
})

it('offers a retry instead of empty zone bars after a failed request', async () => {
  const modal = await openWeek()
  await modal.setProps({ streamsLoading: false, streamsError: true })
  expect(modal.find('[role="img"]').exists()).toBe(false)
  expect(modal.get('[role="alert"]').text()).toContain('errors_recordings_failed')
  await modal.get('[role="alert"] button').trigger('click')
  expect(modal.emitted('retry-streams')).toHaveLength(1)
})

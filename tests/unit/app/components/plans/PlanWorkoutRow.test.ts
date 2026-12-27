// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import PlanWorkoutRow from '../../../../../app/components/plans/dashboard/PlanWorkoutRow.vue'

vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en' } }),
  useTranslate: () => {
    const t = (key: string) => key
    return { t: Object.assign(t, { value: t }) }
  }
}))

it.each([
  ['SKIPPED', true],
  ['PENDING', false]
])('marks a session that is %s: %s', async (completionStatus, isMarked) => {
  const wrapper = await mountSuspended(PlanWorkoutRow, {
    shallow: true,
    global: { mocks: { $t: ({ key }: { key: string }) => key } },
    props: {
      workout: { id: 'w', title: 'Ride', type: 'Ride', date: '2026-03-16', completionStatus },
      today: false,
      local: true,
      busy: false,
      first: true,
      last: true
    }
  })
  expect(wrapper.text().includes('status_skipped')).toBe(isMarked)
})

it.each([
  ['TrailRun', 12500, '12.5 km'],
  ['VirtualRun', 5500, '5.5 km'],
  ['OpenWaterSwim', 1600, '1600 m']
] as const)('shows the planned distance of a %s', async (type, distanceMeters, distance) => {
  const wrapper = await mountSuspended(PlanWorkoutRow, {
    shallow: true,
    global: { mocks: { $t: ({ key }: { key: string }) => key } },
    props: {
      workout: { id: 'w', title: type, type, distanceMeters, date: '2026-03-16' },
      today: false,
      local: true,
      busy: false,
      first: true,
      last: true
    }
  })
  expect(wrapper.text()).toContain(distance)
})

// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import PlanSeasonStrip from '../../../../app/components/plans/dashboard/PlanSeasonStrip.vue'
import PlanOverviewModal from '../../../../app/components/plans/PlanOverviewModal.vue'
import PlanTimelineEditor from '../../../../app/components/plans/PlanTimelineEditor.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const clock = vi.hoisted(() => ({ today: '', timezone: 'America/Los_Angeles' }))

mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date(`${clock.today}T00:00:00Z`),
  timezone: { value: clock.timezone },
  formatDateUTC: (date: Date) => date.toISOString().slice(0, 10),
  formatDuration: () => ''
}))
mockNuxtImport('useAthleteDay', () => () => ({ dayKey: computed(() => clock.today) }))

const setupOf = async (component: any, props: Record<string, unknown>) =>
  ((await mountSuspended(component, { shallow: true, props })).vm as any).$.setupState

const day = (value: string) => `${value}T00:00:00.000Z`

const strip = (today: string, plan: Record<string, unknown> = {}) => {
  clock.today = today
  return setupOf(PlanSeasonStrip, {
    selectedId: null,
    plan: {
      startDate: day('2026-12-27'),
      blocks: [{ id: 'a', durationWeeks: 12, type: 'BASE' }],
      ...plan
    }
  })
}

describe(`plan calendar days (TZ=${process.env.TZ})`, () => {
  it.each([
    ['2027-01-02', 1],
    ['2027-01-03', 2],
    ['2027-03-20', 12]
  ])('counts the week of %s as %i', async (today, week) => {
    expect((await strip(today)).currentWeek).toBe(week)
  })

  // The plan's twelfth week ends on 20 March.
  it.each([
    ['its race is in the last week', '2027-03-20', '2027-03-20', false],
    ['its race is after the last week', '2027-03-21', '2027-03-21', true],
    ['it only lasts its number of weeks', '2027-03-21', null, false],
    ['its own target is later', '2027-04-11', null, true]
  ])('says that the plan ends before the goal when %s', async (_case, target, race, hint) => {
    const state = await strip('2027-01-02', {
      targetDate: day(target),
      goal: { events: race ? [{ id: 'race', date: day(race) }] : [] }
    })

    expect(state.endsBeforeGoal).toBe(hint)
  })

  it('shows the stored start day west of UTC', async () => {
    const state = await setupOf(PlanOverviewModal, { open: true, plan: { blocks: [] } })

    expect(state.formatDate(day('2027-03-02'))).toBe('Mar 2, 2027')
  })

  // Run with a time zone that has daylight saving time to see the difference.
  it('keeps block starts on their day across the change to daylight saving time', async () => {
    const state = await setupOf(PlanTimelineEditor, {
      planId: 'plan-1',
      startDate: day('2027-03-22'),
      blocks: [
        { id: 'a', order: 1, durationWeeks: 1 },
        { id: 'b', order: 2, durationWeeks: 1 }
      ]
    })

    expect(state.calculateBlockStartDate(1).toISOString()).toBe(day('2027-03-29'))
  })
})

it('stops showing week one on the first day after a one-week plan', async () => {
  const state = await strip('2027-01-04', {
    startDate: day('2026-12-28'),
    blocks: [{ id: 'a', type: 'BASE', durationWeeks: 1 }]
  })
  expect(state.currentWeek).toBeNull()
  expect(state.todayPosition).toBeNull()
})

it('keeps the final day when a plan begins at Auckland midnight', async () => {
  const previous = clock.timezone
  clock.timezone = 'Pacific/Auckland'
  try {
    const state = await strip('2027-01-03', {
      startDate: '2026-12-27T11:00:00Z',
      blocks: [{ id: 'a', type: 'BASE', durationWeeks: 1 }]
    })
    expect(state.currentWeek).toBe(1)
    expect(state.todayPosition).toBeCloseTo((6 / 7) * 100)
  } finally {
    clock.timezone = previous
  }
})

// @vitest-environment nuxt

import { athleteWeek } from '../../../fixtures/athlete-week'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import CalendarDayCell from '../../../../../app/components/CalendarDayCell.vue'
import CalendarDayPanel from '../../../../../app/components/activities/CalendarDayPanel.vue'
import CalendarWeekSummary from '../../../../../app/components/activities/CalendarWeekSummary.vue'
import { DEFAULT_CALENDAR_SETTINGS } from '../../../../../app/utils/calendar-settings'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: computed(
      () => (key: string, params?: Record<string, unknown>) =>
        params ? `${key} ${Object.values(params).join(' ')}` : key
    )
  }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const date = new Date('2026-01-14T00:00:00.000Z')
const wellness = { hrv: 65, restingHr: 51, hoursSlept: 7.8 }
const nutrition = { calories: 2400, caloriesGoal: 2500 }

function workout(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id,
    title: `Ride ${id}`,
    type: 'Ride',
    source: 'completed',
    status: 'completed',
    date: '2026-01-14T08:00:00.000Z',
    duration: 3600,
    tss: 60,
    wellness,
    nutrition,
    ...extra
  }
}

const mountCell = (activities: any[], settings = {}) =>
  mountSuspended(CalendarDayCell, {
    props: {
      date,
      activities,
      isOtherMonth: false,
      settings: { ...DEFAULT_CALENDAR_SETTINGS, ...settings }
    }
  })

const panelStubs = {
  USlideover: { template: '<div><slot name="actions" /><slot name="body" /></div>' },
  UDropdownMenu: { props: ['items'], template: '<div />' },
  MiniZoneChart: true,
  MiniWorkoutChart: true
}

const mountPanel = (activities: any[]) =>
  mountSuspended(CalendarDayPanel, {
    props: {
      open: true,
      day: { date, activities },
      hasPrevious: true,
      hasNext: false,
      nutritionEnabled: true,
      streams: {},
      zonesFor: () => null,
      chartPreferenceFor: () => 'power' as const
    },
    global: { stubs: panelStubs }
  })

describe('a day in the calendar', () => {
  it('shows an entered zero in the grid and the opened day, and leaves missing load blank', async () => {
    const ride = workout('ride', athleteWeek.ride)
    for (const mount of [mountCell, mountPanel]) {
      expect((await mount([ride])).text()).toContain('0 TSS')
      expect((await mount([workout('missing', { tss: null })])).text()).not.toContain('TSS')
    }
  })
  it('shows its workouts and leaves recovery and nutrition to the opened day', async () => {
    const text = (await mountCell([workout('a')])).text()

    expect(text).toContain('Ride a')
    expect(text).toContain('1h')
    expect(text).not.toContain('HRV')
    expect(text).not.toContain('kcal')
  })

  it('shows recovery and nutrition when the athlete switched them on', async () => {
    const text = (
      await mountCell([workout('a')], { showWellness: true, showNutrition: true })
    ).text()

    expect(text).toContain('HRV 65')
    expect(text).toContain('2,400 / 2,500 kcal')
  })

  it('counts the entries that do not fit', async () => {
    const text = (await mountCell(['a', 'b', 'c', 'd', 'e'].map((id) => workout(id)))).text()

    expect(text).toContain('Ride c')
    expect(text).not.toContain('Ride d')
    expect(text).toContain('day_more 2')
  })

  it('opens the day from its date', async () => {
    const cell = await mountCell([])
    await cell.get('button').trigger('click')

    expect(cell.emitted('day-click')).toEqual([[date]])
  })
})

describe('the opened day', () => {
  it('says how a workout went against its plan', async () => {
    const text = (
      await mountPanel([workout('a', { linkedPlannedWorkout: { duration: 5400, tss: 90 } })])
    ).text()

    expect(text).toContain('result_shorter')
    expect(text).toContain('result_planned 1h 30m · 90 TSS')
  })

  it('has recovery and nutrition, each with its details', async () => {
    const panel = await mountPanel([workout('a')])

    expect(panel.text()).toContain('day_recovery')
    expect(panel.text()).toContain('2,400')
    await panel.get('[aria-label="calendar_cell_view_wellness"]').trigger('click')
    expect(panel.emitted('wellness-click')).toEqual([[date]])
  })

  it('offers the library on a day without workouts', async () => {
    expect((await mountPanel([])).text()).toContain('day_add_from_library')
  })
})

describe('a week in the calendar', () => {
  const empty = {
    duration: 0,
    distance: 0,
    tss: 0,
    plannedDuration: 0,
    plannedDistance: 0,
    plannedTss: 0,
    ctl: null,
    atl: null,
    tsb: null,
    hasCompleted: false
  }
  const mountWeek = (summary: Record<string, unknown>, isPast = false) =>
    mountSuspended(CalendarWeekSummary, {
      props: { weekNumber: 3, isCurrent: false, isPast, summary: { ...empty, ...summary } as any }
    })

  it('compares completed time and load with the original weekly target', async () => {
    const card = await mountWeek({
      hasCompleted: true,
      duration: 2700,
      tss: 40,
      plannedDuration: 3600,
      plannedTss: 60,
      targetDuration: 7200,
      targetTss: 120
    })
    expect(card.text()).toMatch(/0.8\s*\/ 2 h.*40 \/ 120 TSS/s)
  })
  it('leads with the plan while nothing is done, and with zero once the week is over', async () => {
    const plan = { plannedDuration: 18000, plannedTss: 300, targetDuration: 18000, targetTss: 300 }

    expect((await mountWeek(plan)).text()).toMatch(/5 h.*300 TSS/s)
    expect((await mountWeek(plan, true)).text()).toMatch(/0\s*\/ 5 h.*0 \/ 300 TSS/s)
  })

  it('leads with the target for a load-only week', async () => {
    const text = (await mountWeek({ targetTss: 120 })).text()
    expect(text).toContain('120 TSS')
    expect(text).not.toContain('0 / 120')
  })
  it('shows no numbers for a week without any training', async () => {
    expect((await mountWeek({})).text()).toBe('page_week_number 3')
  })

  it('shows logged food on a day without a calorie goal, and invents none', async () => {
    const text = (
      await mountPanel([workout('a', { nutrition: { calories: 1800, caloriesGoal: null } })])
    ).text()

    expect(text).toContain('1,800')
    expect(text).not.toContain('week_of_planned')
    expect(text).not.toContain('status_planned 0')
  })
})

describe('dropping a planned workout on a completed one', () => {
  const drop = async (planned: Record<string, unknown>) => {
    const cell = await mountCell([workout('done')])
    const data = JSON.stringify({ id: 'plan', source: 'planned', status: 'planned', ...planned })
    await cell.get('[draggable]').trigger('drop', { dataTransfer: { getData: () => data } })
    return cell.emitted()
  }

  it('offers the link on the same day', async () => {
    const emitted = await drop({ date: '2026-01-14T00:00:00.000Z' })
    expect(emitted['link-activity']).toHaveLength(1)
    expect(emitted['reschedule-activity']).toBeUndefined()
  })

  it('moves it from another day, because those cannot be linked', async () => {
    const emitted = await drop({ date: '2026-01-12T00:00:00.000Z' })
    expect(emitted['link-activity']).toBeUndefined()
    expect(emitted['reschedule-activity']).toHaveLength(1)
  })
})

describe('adding to the opened day', () => {
  const buttons = async (day: string) => {
    const panel = await mountSuspended(CalendarDayPanel, {
      props: {
        open: true,
        day: { date: new Date(`${day}T00:00:00.000Z`), activities: [] },
        hasPrevious: false,
        hasNext: false,
        nutritionEnabled: false,
        streams: {},
        zonesFor: () => null,
        chartPreferenceFor: () => 'power' as const
      },
      global: { stubs: panelStubs }
    })
    return panel.text()
  }

  it('offers to log an activity up to today', async () => {
    expect(await buttons('2026-01-14')).toContain('log_title')
    const future = await buttons('2999-01-01')
    expect(future).not.toContain('log_title')
    expect(future).toContain('day_add_from_library')
  })
})

it('shows a standalone event as a race on both the day and its panel', async () => {
  const event = workout('race', {
    source: 'event',
    type: 'Event',
    title: 'Spring Tour',
    status: 'active'
  })
  for (const view of [await mountCell([event]), await mountPanel([event])]) {
    expect(view.text()).toContain('Spring Tour')
    expect(view.text()).not.toContain('1h')
  }
})

it('retains the day workouts and lets the athlete retry unavailable recordings', async () => {
  const panel = await mountPanel([workout('a', { hasStreams: true })])
  await panel.setProps({ streamsError: true })
  expect(panel.text()).toContain('Ride a')
  expect(panel.get('[role="alert"]').text()).toContain('errors_recordings_failed')
  await panel.get('[role="alert"] button').trigger('click')
  expect(panel.emitted('retry-streams')).toHaveLength(1)
})

it('sorts A races with high priority goals and gives both a star', async () => {
  const cell = await mountSuspended(CalendarDayCell, {
    props: {
      date,
      isOtherMonth: false,
      activities: ['B', 'HIGH', 'C', 'A'].map((priority) =>
        workout(priority, { priority, source: priority === 'HIGH' ? 'goal' : 'event' })
      )
    },
    global: { stubs: { UIcon: { props: ['name'], template: '<span :data-icon="name" />' } } }
  })
  const entries = cell.findAll('button').filter((button) => button.text().includes('Ride'))
  expect(
    entries.map((button) => [button.text(), button.get('[data-icon]').attributes('data-icon')])
  ).toEqual([
    ['Ride HIGH', 'i-ph-star-bold'],
    ['Ride A', 'i-ph-star-bold'],
    ['Ride B', 'i-ph-flag-bold'],
    ['Ride C', 'i-ph-flag-bold']
  ])
})

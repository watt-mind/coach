// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import CoachCalendarPanel from '../../../../../app/components/coaching/CoachCalendarPanel.vue'
import CoachCalendarDayCard from '../../../../../app/components/coaching/CoachCalendarDayCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

vi.mock('../../../../../app/composables/useFormat', () => ({
  useFormat: () => ({
    formatDateUTC: (date: string | Date) => new Date(date).toISOString().slice(0, 10),
    getUserLocalDate: () => new Date('2026-07-29T00:00:00Z')
  })
}))

const mountPanel = () =>
  mount(CoachCalendarPanel, {
    props: {
      athlete: { id: 'athlete-1', name: 'Athlete One', image: null },
      athleteOptions: [],
      selectedAthleteId: 'athlete-1',
      viewMode: 'week-board',
      currentDate: new Date('2026-07-27T00:00:00Z'),
      data: { activities: [] }
    },
    global: {
      stubs: {
        UAvatar: { template: '<div />' },
        USelectMenu: { template: '<div />' },
        UBadge: { template: '<div><slot /></div>' },
        USkeleton: { template: '<div />' },
        UAlert: { props: ['description'], template: '<div>{{ description }}</div>' },
        CoachCalendarDayCard: true
      }
    }
  })

describe('CoachCalendarPanel drop handling', () => {
  it('swallows a malformed JSON drop payload instead of throwing', () => {
    const wrapper = mountPanel()
    const firstDayCard = wrapper.findComponent(CoachCalendarDayCard)
    expect(firstDayCard.exists()).toBe(true)

    const dropEvent = {
      dataTransfer: {
        getData: () => '{not valid json'
      }
    }

    expect(() => firstDayCard.vm.$emit('drop', dropEvent)).not.toThrow()

    wrapper.unmount()
  })

  it('ignores a drop payload with no application/json data', () => {
    const wrapper = mountPanel()
    const firstDayCard = wrapper.findComponent(CoachCalendarDayCard)

    const dropEvent = {
      dataTransfer: {
        getData: () => ''
      }
    }

    expect(() => firstDayCard.vm.$emit('drop', dropEvent)).not.toThrow()
    expect(wrapper.emitted('movePlannedWorkout')).toBeUndefined()
    expect(wrapper.emitted('scheduleTemplate')).toBeUndefined()
    expect(wrapper.emitted('duplicatePlannedWorkout')).toBeUndefined()

    wrapper.unmount()
  })
})

describe('CoachCalendarPanel copy without dragging', () => {
  it('asks for the same copy as a drop on the other calendar', () => {
    const wrapper = mountPanel()
    const firstDayCard = wrapper.findComponent(CoachCalendarDayCard)

    firstDayCard.vm.$emit('copy-activity', 'athlete-2', { id: 'workout-1' })

    expect(wrapper.emitted('duplicatePlannedWorkout')).toEqual([
      [
        {
          sourceAthleteId: 'athlete-1',
          targetAthleteId: 'athlete-2',
          workoutId: 'workout-1',
          date: new Date('2026-07-27T00:00:00Z')
        }
      ]
    ])

    wrapper.unmount()
  })
})

describe('CoachCalendarPanel timezone-aware bucketing', () => {
  it('places completed activities on their server dateKey even when UTC date is the next day', () => {
    const wrapper = mount(CoachCalendarPanel, {
      props: {
        athlete: { id: 'athlete-1', name: 'Athlete One', image: null },
        athleteOptions: [],
        selectedAthleteId: 'athlete-1',
        viewMode: 'week-board',
        currentDate: new Date('2026-07-27T00:00:00Z'),
        data: {
          activities: [
            {
              id: 'w-evening',
              title: 'Evening Ride',
              date: '2026-07-28T01:30:00.000Z',
              dateKey: '2026-07-27',
              source: 'completed',
              status: 'completed'
            }
          ],
          daySummaries: {
            '2026-07-27': { completedCount: 1, completedTss: 65 }
          }
        }
      },
      global: {
        stubs: {
          UAvatar: { template: '<div />' },
          USelectMenu: { template: '<div />' },
          UBadge: { template: '<div><slot /></div>' },
          USkeleton: { template: '<div />' },
          UAlert: { props: ['description'], template: '<div>{{ description }}</div>' },
          CoachCalendarDayCard: true
        }
      }
    })

    const dayCards = wrapper.findAllComponents(CoachCalendarDayCard)
    const mondayActivities = dayCards[0]!.props('activities') as any[]
    const tuesdayActivities = dayCards[1]!.props('activities') as any[]

    expect(mondayActivities.map((a) => a.id)).toEqual(['w-evening'])
    expect(tuesdayActivities).toEqual([])

    wrapper.unmount()
  })
})

it('uses a fallback instead of the calendar request line', async () => {
  const wrapper = mountPanel()
  await wrapper.setProps({ error: new Error('[GET] "/api/coaching/calendar": 500') })
  expect(wrapper.text()).toContain('calendar_lane_failed_desc')
  expect(wrapper.text()).not.toContain('[GET]')
  wrapper.unmount()
})

it('uses the same readiness as the coach list when recovery differs', async () => {
  const panel = mountPanel()
  await panel.setProps({
    data: {
      activities: [],
      daySummaries: { '2026-07-27': { readinessScore: 8 } },
      wellnessByDate: { '2026-07-27': { recoveryScore: 81 } }
    }
  })
  expect(panel.findComponent(CoachCalendarDayCard).props('readinessScore')).toBe(8)
})

it('identifies both years of a week spanning New Year', async () => {
  const panel = mountPanel()
  await panel.setProps({ currentDate: new Date('2026-12-28'), showDateLabel: true })
  expect(panel.text()).toMatch(/2026.*2027/)
  panel.unmount()
})

it('keeps readiness without showing a completed workout on a wellness-only day', async () => {
  const panel = mountPanel()
  await panel.setProps({
    data: {
      activities: [
        {
          id: '2026-07-27',
          title: 'Wellness',
          date: '2026-07-27',
          source: 'wellness',
          status: 'completed'
        }
      ],
      daySummaries: { '2026-07-27': { readinessScore: 54 } }
    }
  })
  const day = panel.findComponent(CoachCalendarDayCard)
  expect(day.props('readinessScore')).toBe(54)
  expect(day.props('activities')).toEqual([])
  panel.unmount()
})

it('marks today separately for athletes on opposite sides of midnight', async () => {
  vi.useFakeTimers({
    now: new Date('2026-07-29T13:00Z'),
    toFake: ['Date', 'setInterval', 'clearInterval']
  })
  try {
    const panel = mountPanel()
    const today = () =>
      panel
        .findAllComponents(CoachCalendarDayCard)
        .find((card) => card.props('isToday'))
        ?.props('date')
    await panel.setProps({ athlete: { id: 'west', timezone: 'Pacific/Honolulu' } })
    expect(today()).toEqual(new Date('2026-07-29'))
    await panel.setProps({ athlete: { id: 'east', timezone: 'Pacific/Kiritimati' } })
    expect(today()).toEqual(new Date('2026-07-30'))
    vi.setSystemTime(new Date('2026-07-30T10:00Z'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(today()).toEqual(new Date('2026-07-31'))
    panel.unmount()
  } finally {
    vi.useRealTimers()
  }
})

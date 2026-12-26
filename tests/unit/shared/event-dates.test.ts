import { describe, expect, it } from 'vitest'

import { describeEventDates, multiDayEventGuidance } from '../../../server/utils/event-schedule'
import {
  calendarDaysBetween,
  eventDayCount,
  eventDays,
  eventLastDay,
  isMultiDayEventRunning,
  movedEventEnd
} from '../../../shared/event-dates'

describe('event dates (CW-1219)', () => {
  // Events from Intervals.icu carry their local start time as UTC.
  const tour = { date: '2026-05-01T08:30:00Z', endDate: '2026-05-03T00:00:00Z' }
  const race = { date: '2026-05-01T08:30:00Z', endDate: null }

  it('counts the days', () => {
    expect([eventDayCount(tour), eventLastDay(tour)]).toEqual([3, '2026-05-03'])
    expect([eventDayCount(race), eventLastDay(race)]).toEqual([1, '2026-05-01'])
    expect(eventDayCount({ ...tour, endDate: '2026-04-01T00:00:00Z' })).toBe(1)
  })

  it('lists the days', () => {
    expect(eventDays(tour)).toEqual(['2026-05-01', '2026-05-02', '2026-05-03'])
    expect(eventDays(race)).toEqual(['2026-05-01'])
  })

  it('knows whether an event over several days is under way', () => {
    const running = ['2026-04-30', '2026-05-01', '2026-05-03', '2026-05-04'].map((day) =>
      isMultiDayEventRunning(tour, day)
    )
    expect(running).toEqual([false, true, true, false])
    expect(isMultiDayEventRunning(race, '2026-05-01')).toBe(false)
  })

  it('keeps the length when the event moves', () => {
    expect(movedEventEnd(tour, new Date('2026-06-10T07:00:00Z'))).toEqual(
      new Date('2026-06-12T00:00:00Z')
    )
    expect(movedEventEnd(race, new Date('2026-06-10T07:00:00Z'))).toBeNull()
  })

  it('tells the AI about several days only when there are some', () => {
    expect(describeEventDates(tour)).toBe('2026-05-01 to 2026-05-03 (3 days in a row)')
    expect(describeEventDates(race)).toBe('2026-05-01')
    expect(multiDayEventGuidance([race])).toBe('')
    expect(multiDayEventGuidance([race, tour])).toContain('back-to-back')
  })
})

describe('calendar days between', () => {
  it('counts calendar days whatever the time of day or a clock change', () => {
    expect(calendarDaysBetween('2026-09-26', '2026-09-27T12:00:00Z')).toBe(1)
    expect(calendarDaysBetween('2026-10-25', new Date('2026-10-26T00:00:00Z'))).toBe(1)
    expect(calendarDaysBetween('2026-06-03T00:00:00Z', '2026-06-03T23:59:00Z')).toBe(0)
    expect(calendarDaysBetween('2026-06-03', '2026-06-01')).toBe(-2)
  })
})

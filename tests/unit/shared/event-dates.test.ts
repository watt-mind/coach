import { describe, expect, it, vi } from 'vitest'

import {
  describeEventDates,
  describeRace,
  goalContextText,
  loadEventDays,
  multiDayEventGuidance
} from '../../../server/utils/event-schedule'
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

describe('races in AI contexts', () => {
  it('says only what is known about a race', () => {
    const date = '2026-05-01T00:00:00Z'
    expect(describeRace({ title: 'Run', date, priority: null, distance: null })).toBe(
      '[No priority] Run: 2026-05-01'
    )
    expect(
      describeRace({
        title: 'Fondo',
        date,
        priority: 'A',
        type: 'Ride',
        subType: 'Gran Fondo',
        distance: 100,
        elevation: 1500,
        expectedDuration: 4,
        terrain: 'Hilly'
      })
    ).toBe(
      '[Priority A] Fondo: 2026-05-01, Ride, Gran Fondo, 100 km, 1500 m of climbing, expected time 4 h, terrain: Hilly'
    )
  })

  it('rounds an expected time that is kept to the second', () => {
    const race = { title: 'Fondo', date: '2026-05-01T00:00:00Z', priority: 'A' }
    expect(describeRace({ ...race, expectedDuration: 12000 / 3600 })).toContain(
      'expected time 3.33 h'
    )
  })

  it('leaves copied race facts out of the context of a goal with races', () => {
    const aiContext =
      'Type: EVENT. Goal: Race. Phase Preference: BUILD. Race Type: Gravel. Distance: 42.2km. Terrain: Rolling. Why not.'
    expect(goalContextText({ aiContext, events: [{}] })).toBe(
      'Type: EVENT. Goal: Race. Phase Preference: BUILD. Why not.'
    )
    expect(goalContextText({ aiContext, events: [] })).toBe(aiContext)
    expect(goalContextText({ aiContext: 'Goal: Race. Distance: nullkm. Elevation: 5m.' })).toBe(
      'Goal: Race. Elevation: 5m.'
    )
  })

  it('finds the days of an event that began long before, and of one stored at noon', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { date: new Date('2026-05-01T12:00:00Z'), endDate: new Date('2026-05-03') }
      ])
    const from = new Date('2026-05-02')
    const days = await loadEventDays({ event: { findMany } } as any, 'user', from, from)

    expect([...days]).toEqual(['2026-05-01', '2026-05-02', '2026-05-03'])
    expect(findMany.mock.calls[0]![0].where).toEqual({
      userId: 'user',
      OR: [{ date: { gte: from } }, { endDate: { gte: from } }],
      date: { lt: new Date('2026-05-03') }
    })
  })
})

describe('events of more than three weeks', () => {
  const date = new Date('2026-05-01')
  const load = (event: object) =>
    loadEventDays({ event: { findMany: async () => [event] } } as any, 'user', date, date)

  it.each([
    ['a holiday without a priority', '2026-05-22', null, 0],
    ['a stage race of 21 days', '2026-05-21', null, 21],
    ['a long race with a priority', '2026-05-30', 'A', 30]
  ])('keep training out of %s only when it is a race', async (_name, end, priority, days) => {
    const event = { date, endDate: new Date(end), priority }
    expect((await load(event)).size).toBe(days)
    expect(multiDayEventGuidance([event]) === '').toBe(days === 0)
  })
})

it('keeps training during an event of the type Other, unless it has a priority', async () => {
  const date = new Date('2026-05-04')
  const camp = { date, endDate: new Date('2026-05-08'), type: 'Other', subType: 'Other' }
  const daysOf = async (event: object) => {
    const findMany = vi.fn().mockResolvedValue([event])
    const days = await loadEventDays({ event: { findMany } } as any, 'user', date, date)
    expect(findMany.mock.calls[0]![0].select.subType).toBe(true)
    return days.size
  }
  await expect(daysOf({ ...camp, priority: null })).resolves.toBe(0)
  await expect(daysOf({ ...camp, priority: 'B' })).resolves.toBe(5)
  await expect(daysOf({ ...camp, priority: null, subType: 'Road Race' })).resolves.toBe(5)
  // An imported race without a sport
  await expect(daysOf({ ...camp, priority: null, subType: null })).resolves.toBe(5)
})

describe('calendar days between', () => {
  it('counts calendar days whatever the time of day or a clock change', () => {
    expect(calendarDaysBetween('2026-09-26', '2026-09-27T12:00:00Z')).toBe(1)
    expect(calendarDaysBetween('2026-10-25', new Date('2026-10-26T00:00:00Z'))).toBe(1)
    expect(calendarDaysBetween('2026-06-03T00:00:00Z', '2026-06-03T23:59:00Z')).toBe(0)
    expect(calendarDaysBetween('2026-06-03', '2026-06-01')).toBe(-2)
  })
})

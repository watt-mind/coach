import { describe, expect, it } from 'vitest'
import { filterGoalsForContext, goalRaceDate } from '../../../../server/utils/goal-context'
import { daysUntilStoredDay, toStoredDay } from '../../../../server/utils/date'

const keeps = (eventDate: string, timezone: string, now: string) =>
  filterGoalsForContext([{ eventDate: new Date(eventDate) }], timezone, new Date(now)).length === 1

describe('filterGoalsForContext', () => {
  it('keeps a goal on its event day when the date is stored as local midnight', () => {
    expect(keeps('2026-10-22T22:00:00Z', 'Europe/Budapest', '2026-10-23T08:00:00Z')).toBe(true)
  })

  it('drops the goal the day after', () => {
    expect(keeps('2026-10-22T22:00:00Z', 'Europe/Budapest', '2026-10-24T08:00:00Z')).toBe(false)
  })

  it('drops an end-of-day date the day after for users west of UTC', () => {
    expect(keeps('2026-10-24T06:59:59Z', 'America/Los_Angeles', '2026-10-24T18:00:00Z')).toBe(false)
  })

  it('keeps a goal stored as UTC midnight through that day', () => {
    expect(keeps('2026-10-23T00:00:00Z', 'America/Los_Angeles', '2026-10-24T05:00:00Z')).toBe(true)
  })

  it('accepts the user day as UTC midnight for the reference date', () => {
    expect(keeps('2026-10-23T06:59:59Z', 'America/Los_Angeles', '2026-10-23T00:00:00Z')).toBe(false)
    expect(keeps('2026-10-24T06:59:59Z', 'America/Los_Angeles', '2026-10-23T00:00:00Z')).toBe(true)
  })
})

it('keeps a goal until the last day of its last race', () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`)
  const stageRace = { date: day('2026-07-04'), endDate: day('2026-07-06') }
  const goal = { eventDate: day('2026-07-04'), targetDate: day('2026-07-04'), events: [stageRace] }
  const isKept = (today: string) => filterGoalsForContext([goal], 'UTC', day(today)).length === 1

  expect(isKept('2026-07-06')).toBe(true)
  expect(isKept('2026-07-07')).toBe(false)
})

describe('stored goal days', () => {
  const tz = 'America/New_York'

  it('writes every client form as UTC midnight of the chosen day', () => {
    for (const written of [
      '2026-06-10T00:00:00Z', // UTC midnight
      '2026-06-10T04:00:00Z', // local midnight
      '2026-06-11T03:59:59Z' // local end of day
    ]) {
      expect(toStoredDay(new Date(written), tz).toISOString()).toBe('2026-06-10T00:00:00.000Z')
    }
  })

  it('counts days to the printed date, whatever the time of day', () => {
    const morning = new Date('2026-06-08T11:00:00Z')
    const lateEvening = new Date('2026-06-09T03:00:00Z') // still 8 June locally
    for (const stored of ['2026-06-10T00:00:00Z', '2026-06-11T03:59:59Z']) {
      expect(daysUntilStoredDay(new Date(stored), tz, morning)).toBe(2)
      expect(daysUntilStoredDay(new Date(stored), tz, lateEvening)).toBe(2)
    }
  })
})

it('drops an undated event goal once its races are over', () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`)
  const race = { date: day('2026-07-04'), endDate: null }
  const kept = (goal: object, today = '2026-07-05') =>
    filterGoalsForContext([goal], 'UTC', day(today)).length === 1

  expect(kept({ type: 'EVENT', events: [race] }, '2026-07-04')).toBe(true)
  expect(kept({ type: 'EVENT', events: [race] })).toBe(false)
  expect(kept({ type: 'EVENT', events: [] })).toBe(true)
  // Its own objective outlives the race
  expect(kept({ type: 'PERFORMANCE', events: [race] })).toBe(true)
})

describe('goalRaceDate (CW-1516)', () => {
  const typed = new Date('2026-10-10T00:00:00Z')
  it.each([
    ['the deadline of an event goal without a race', { type: 'EVENT', targetDate: typed }, typed],
    ['a stored event date', { type: 'PERFORMANCE', eventDate: typed }, typed],
    ['no deadline of another goal', { type: 'PERFORMANCE', targetDate: typed }, null],
    [
      'no deadline next to a race',
      { type: 'EVENT', targetDate: typed, events: [{ date: typed }] },
      null
    ]
  ])('takes %s', (_name, goal, date) => {
    expect(goalRaceDate(goal)).toBe(date)
  })
})

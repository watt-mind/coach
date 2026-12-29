import { describe, expect, it } from 'vitest'
import {
  describePlanRaceGap,
  isPlanOver,
  planLastDay
} from '../../../../../server/utils/plans/plan-span'

const day = (date: string) => new Date(`${date}T00:00:00Z`)
// 16 weeks from Monday, January 4 to Sunday, April 25
const blocks = [
  { startDate: day('2027-01-04'), durationWeeks: 14 },
  { startDate: day('2027-04-12'), durationWeeks: 2 }
]

describe('the last day of a plan', () => {
  it('is the last day of its last week', () => {
    expect(planLastDay(blocks)).toBe('2027-04-25')
    expect(planLastDay([])).toBeNull()
  })

  it('counts weeks that an insertion has moved behind their block', () => {
    const [base, peak] = blocks
    const moved = { ...peak!, weeks: [{ endDate: day('2027-05-02') }] }
    expect(planLastDay([base!, moved])).toBe('2027-05-02')
  })

  it('is still a day of the plan', () => {
    expect(isPlanOver(blocks, day('2027-04-25'))).toBe(false)
    expect(isPlanOver(blocks, day('2027-04-26'))).toBe(true)
    expect(isPlanOver([], day('2027-04-26'))).toBe(false)
  })
})

describe('describePlanRaceGap', () => {
  const today = day('2027-03-01')
  const gap = (race: string, end?: string, now = today) =>
    describePlanRaceGap(
      { blocks, targetDate: day(end ?? race) },
      { type: 'EVENT', events: [{ date: day(race), endDate: end ? day(end) : null }] },
      'UTC',
      now
    )

  it.each([
    ['2027-04-25', undefined],
    ['2027-04-19', undefined],
    ['2027-04-24', '2027-04-27']
  ])('says nothing about a race in the last week (%s to %s)', (first, last) => {
    expect(gap(first, last)).toBe('')
  })

  it('tells how long before the race the plan ends', () => {
    expect(gap('2027-05-09')).toContain(
      'The plan ends on 2027-04-25, 14 days (2 weeks) before the race on 2027-05-09.'
    )
    expect(gap('2027-04-26')).toContain('1 day before')
  })

  it('tells how long before the end of the plan the race is', () => {
    expect(gap('2027-04-04')).toContain('The race ends on 2027-04-04, 21 days (3 weeks) before')
    expect(gap('2027-04-04', undefined, day('2027-04-05'))).toBe('')
  })

  it('reads the day of a race that the athlete typed, and no other deadline', () => {
    const plan = { blocks, targetDate: null }
    const targetDate = day('2027-05-09')
    expect(describePlanRaceGap(plan, { type: 'EVENT', targetDate }, 'UTC', today)).toContain(
      '2027-05-09'
    )
    expect(describePlanRaceGap(plan, { type: 'PERFORMANCE', targetDate }, 'UTC', today)).toBe('')
    expect(describePlanRaceGap(plan, null, 'UTC', today)).toBe('')
  })
})

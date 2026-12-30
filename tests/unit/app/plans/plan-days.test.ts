import { describe, expect, it } from 'vitest'
import {
  findBlockOfDay,
  findWeekOfDay,
  isBlockOver,
  isWeekOver
} from '../../../../app/utils/plan-days'

describe.each(['00:00', '08:30', '23:00'])('a plan that was made at %s', (time) => {
  const at = (day: string) => `${day}T${time}:00.000Z`
  const today = (day: string) => new Date(`${day}T00:00:00.000Z`)
  const weeks = [
    { id: 1, startDate: at('2027-01-04'), endDate: at('2027-01-10') },
    { id: 2, startDate: at('2027-01-11'), endDate: at('2027-01-17') }
  ]
  const blocks = [
    { id: 'a', startDate: at('2027-01-04'), durationWeeks: 1 },
    { id: 'b', startDate: at('2027-01-11'), durationWeeks: 1 }
  ]

  it.each([
    ['2027-01-03', undefined, undefined],
    ['2027-01-04', 1, 'a'],
    ['2027-01-10', 1, 'a'],
    ['2027-01-11', 2, 'b'],
    ['2027-01-17', 2, 'b'],
    ['2027-01-18', undefined, undefined]
  ])('finds its week and block on %s', (day, week, block) => {
    expect(findWeekOfDay(weeks, today(day))?.id).toBe(week)
    expect(findBlockOfDay(blocks, today(day))?.id).toBe(block)
  })

  it('is over on the day after the last one', () => {
    expect(isWeekOver(weeks[0], today('2027-01-10'))).toBe(false)
    expect(isWeekOver(weeks[0], today('2027-01-11'))).toBe(true)
    expect(isBlockOver(blocks[0], today('2027-01-10'))).toBe(false)
    expect(isBlockOver(blocks[0], today('2027-01-11'))).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import { firstOpenWeek } from '../../../../app/utils/first-open-week'

const week = (endDate: string, volumeTargetMinutes = 300, tssTarget = 250) => ({
  endDate: `${endDate}T00:00:00.000Z`,
  volumeTargetMinutes,
  tssTarget
})
const today = new Date('2027-01-10T00:00:00Z')

describe('firstOpenWeek', () => {
  it('takes the week that ends today, not one that is over', () => {
    const weeks = [week('2027-01-03'), week('2027-01-10'), week('2027-01-17')]
    expect(firstOpenWeek(weeks, today)).toBe(weeks[1])
  })

  it('skips a week off, which never gets workouts', () => {
    const weeks = [week('2027-01-10', 0, 0), week('2027-01-17')]
    expect(firstOpenWeek(weeks, today)).toBe(weeks[1])
  })

  it('finds none in a plan that is over or off for the rest', () => {
    expect(firstOpenWeek([week('2027-01-03'), week('2027-01-17', 0, 0)], today)).toBeUndefined()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ageOn } from '../../../shared/age'
import { calculateAge } from '../../../server/utils/date'

describe('age', () => {
  afterEach(() => vi.useRealTimers())

  const born = new Date('2001-12-26T00:00:00Z')

  it.each([
    ['2026-12-25', 24],
    ['2026-12-26', 25]
  ])('is counted in completed years on %s', (day, age) => {
    expect(ageOn(born, new Date(`${day}T00:00:00Z`))).toBe(age)
  })

  it.each([
    ['UTC', '2026-12-26T03:00:00Z', 25],
    ['America/New_York', '2026-12-26T03:00:00Z', 24],
    ['Asia/Tokyo', '2026-12-25T16:00:00Z', 25]
  ])('changes on the birthday of an athlete in %s', (timezone, now, age) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(now))
    expect(calculateAge(born, timezone)).toBe(age)
  })

  it('is unknown without a birth date', () => {
    expect(calculateAge(null, 'UTC')).toBeNull()
  })
})

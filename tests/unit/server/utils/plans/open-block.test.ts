import { describe, expect, it } from 'vitest'
import { findFirstOpenBlockIndex } from '../../../../../server/utils/plans/open-block'

const day = (value: string) => new Date(`${value}T00:00:00Z`)
const blocks = [
  { startDate: day('2026-01-05'), durationWeeks: 2 },
  { startDate: day('2026-01-19'), durationWeeks: 4 }
]

describe('findFirstOpenBlockIndex', () => {
  it.each([
    ['2025-12-01', 0],
    ['2026-01-18', 0],
    ['2026-01-19', 1],
    ['2027-01-01', 0]
  ])('on %s is block %i', (today, index) => {
    expect(findFirstOpenBlockIndex(blocks, day(today))).toBe(index)
  })
})

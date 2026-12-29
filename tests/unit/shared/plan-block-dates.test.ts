import { describe, expect, it } from 'vitest'
import { planBlockStarts } from '../../../shared/plan-block-dates'

describe('the block dates after a timeline edit (CW-1627)', () => {
  const block = (id: string, startDate: string, durationWeeks = 4) => ({
    id,
    startDate: `${startDate}T00:00:00.000Z`,
    durationWeeks
  })
  // The middle block was removed and its weeks stayed free.
  const stored = [block('a', '2027-01-04'), block('c', '2027-03-01')]
  const starts = (...blocks: Array<{ id: string; durationWeeks: number }>) =>
    planBlockStarts('2027-01-04T00:00:00.000Z', stored, blocks).map((day) =>
      day.toISOString().slice(0, 10)
    )

  it('keeps a gap that the plan already has', () => {
    expect(starts(...stored)).toEqual(['2027-01-04', '2027-03-01'])
    expect(starts({ id: 'a', durationWeeks: 5 }, stored[1]!)).toEqual(['2027-01-04', '2027-03-08'])
  })

  it('closes the place of a removed or added block as before', () => {
    expect(starts({ id: 'new-1', durationWeeks: 1 }, stored[0]!)).toEqual([
      '2027-01-04',
      '2027-01-11'
    ])
  })
})

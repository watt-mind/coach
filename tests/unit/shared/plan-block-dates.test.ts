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
    startsOn('2027-01-01', ...blocks)
  const startsOn = (today: string, ...blocks: Array<{ id: string; durationWeeks: number }>) =>
    planBlockStarts('2027-01-04T00:00:00.000Z', stored, blocks, new Date(today)).map((day) =>
      day.toISOString().slice(0, 10)
    )

  it('keeps a gap that the plan already has', () => {
    expect(starts(...stored)).toEqual(['2027-01-04', '2027-03-01'])
    expect(starts({ id: 'a', durationWeeks: 5 }, stored[1]!)).toEqual(['2027-01-04', '2027-03-08'])
  })

  it('keeps blocks that overlap, but none takes the days of another one', () => {
    const overlapping = [block('a', '2027-01-04'), block('b', '2027-01-25')]
    const planStart = '2027-01-04T00:00:00.000Z'
    const startsOf = (...blocks: Array<{ id: string; durationWeeks: number }>) =>
      planBlockStarts(planStart, overlapping, blocks, new Date(planStart)).map((day) =>
        day.toISOString().slice(0, 10)
      )
    const [a, b] = overlapping as [(typeof overlapping)[0], (typeof overlapping)[0]]
    expect(startsOf(a, b)).toEqual(['2027-01-04', '2027-01-25'])
    expect(startsOf(b, a)).toEqual(['2027-01-04', '2027-02-01'])
  })

  it('closes the place of a removed or added block as before', () => {
    expect(starts({ id: 'new-1', durationWeeks: 1 }, stored[0]!)).toEqual([
      '2027-01-04',
      '2027-01-11'
    ])
  })
  it('starts a new block no earlier than today, on the weekday of the plan (CW-1630)', () => {
    const added = { id: 'new-1', durationWeeks: 4 }
    expect(startsOn('2027-02-03', added)).toEqual(['2027-02-08'])
    expect(startsOn('2027-02-08', added)).toEqual(['2027-02-08'])
    expect(startsOn('2027-06-02', ...stored, added)).toEqual([
      '2027-01-04',
      '2027-03-01',
      '2027-06-07'
    ])
  })
})

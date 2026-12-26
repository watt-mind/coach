import { describe, expect, it } from 'vitest'
import { addUtcDays, placePlanWeeks } from '../../../../../server/utils/plans/insert-weeks'

const day = (key: string) => new Date(`${key}T00:00:00.000Z`)
const stored = (weekNumber: number, start: string) => ({
  weekNumber,
  isNew: false,
  dates: { start: day(start), end: addUtcDays(day(start), 6) }
})
const added = (weekNumber: number) => ({ weekNumber, isNew: true })

describe('the dates of a plan with new weeks (CW-1425)', () => {
  // The clocks change on March 28, 2027.
  const place = (first: any[], second: any[]) => {
    const blocks = [
      { order: 1, durationWeeks: first.length, startDate: day('2027-03-15'), weeks: first },
      { order: 2, durationWeeks: second.length, startDate: day('2027-03-29'), weeks: second }
    ]
    const { weekSlots, blockStarts } = placePlanWeeks(day('2027-03-15'), blocks, day('2027-03-01'))
    const key = (date: Date) => date.toISOString().slice(0, 10)
    return {
      weeks: [...weekSlots.values()].map(({ start }) => key(start)),
      blocks: blocks.map((block) => key(blockStarts.get(block)!))
    }
  }

  it('makes room for several new weeks at once', () => {
    expect(
      place(
        [stored(1, '2027-03-15'), added(2), stored(3, '2027-03-22'), added(4)],
        [stored(1, '2027-03-29'), added(2), stored(3, '2027-04-05')]
      )
    ).toEqual({
      weeks: [
        '2027-03-15',
        '2027-03-22',
        '2027-03-29',
        '2027-04-05',
        '2027-04-12',
        '2027-04-19',
        '2027-04-26'
      ],
      blocks: ['2027-03-15', '2027-04-12']
    })
  })

  it('moves a block whose first week is new now', () => {
    expect(
      place(
        [stored(1, '2027-03-15'), added(2), stored(3, '2027-03-22')],
        [added(1), stored(2, '2027-04-05')]
      ).blocks
    ).toEqual(['2027-03-15', '2027-04-05'])
  })
})

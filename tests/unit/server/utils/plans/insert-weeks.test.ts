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

describe('the dates of a plan with removed weeks (CW-1627)', () => {
  const place = (today: string, removed: string[]) => {
    const weeks = [stored(1, '2027-03-29')]
    const block = { order: 2, durationWeeks: 1, startDate: day('2027-03-29'), weeks }
    const { weekSlots, blockStarts } = placePlanWeeks(
      day('2027-03-15'),
      [block],
      day(today),
      removed.map((start) => ({ start: day(start), end: addUtcDays(day(start), 6) }))
    )
    return [weekSlots.get(weeks[0]!)!.start, blockStarts.get(block)!]
  }

  it('moves later weeks up, but never to before today', () => {
    const removed = ['2027-03-15', '2027-03-22']
    expect(place('2027-03-01', removed)).toEqual([day('2027-03-15'), day('2027-03-15')])
    expect(place('2027-03-17', removed)).toEqual([day('2027-03-22'), day('2027-03-22')])
    // Weeks that are over free no days.
    expect(place('2027-03-29', removed)).toEqual([day('2027-03-29'), day('2027-03-29')])
  })

  it('keeps a gap that the plan already has', () => {
    expect(place('2027-03-01', [])).toEqual([day('2027-03-29'), day('2027-03-29')])
  })
})

describe('new weeks of a plan that has begun (CW-1630)', () => {
  const place = (today: string, blocks: any[], removed: any[] = []) => {
    const { weekSlots, blockStarts } = placePlanWeeks(
      day('2027-01-04'),
      blocks,
      day(today),
      removed
    )
    const key = (date: Date) => date.toISOString().slice(0, 10)
    return {
      weeks: [...weekSlots.values()].map(({ start }) => key(start)),
      blocks: blocks.map((block) => key(blockStarts.get(block)!))
    }
  }
  const block = (order: number, weeks: any[], startDate?: string) => ({
    order,
    durationWeeks: weeks.length,
    startDate: startDate && day(startDate),
    weeks
  })
  const starts = Array.from({ length: 8 }, (_, week) => addUtcDays(day('2027-01-04'), week * 7))

  it('do not start in the past when all others were removed', () => {
    const removed = starts.map((start) => ({ start, end: addUtcDays(start, 6) }))
    expect(place('2027-02-03', [block(1, [added(1), added(2)])], removed)).toEqual({
      weeks: ['2027-02-08', '2027-02-15'],
      blocks: ['2027-02-08']
    })
  })

  it('do not start in the past behind weeks that are all over', () => {
    const over = [stored(1, '2027-01-04'), stored(2, '2027-01-11')]
    expect(
      place('2027-02-08', [block(1, [...over, added(3)], '2027-01-04'), block(2, [added(1)])])
    ).toEqual({
      weeks: ['2027-01-04', '2027-01-11', '2027-02-08', '2027-02-15'],
      blocks: ['2027-01-04', '2027-02-15']
    })
  })

  it('move the weeks still to come instead of lying on them', () => {
    const later = block(2, [stored(1, '2027-02-08')], '2027-02-08')
    expect(place('2027-02-03', [block(1, [added(1)]), later])).toEqual({
      weeks: ['2027-02-08', '2027-02-15'],
      blocks: ['2027-02-08', '2027-02-15']
    })
  })
})

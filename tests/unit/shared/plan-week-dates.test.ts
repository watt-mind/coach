import { describe, expect, it } from 'vitest'
import { placeTimeline, planBlockStarts } from '../../../shared/plan-week-dates'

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

  describe('of the weeks that the blocks really have (CW-1633)', () => {
    const DAY_MS = 86_400_000
    const withWeeks = (id: string, order: number, ...starts: string[]) => ({
      id,
      order,
      startDate: starts[0]!,
      durationWeeks: starts.length,
      weeks: starts.map((startDate, index) => ({
        id: `${id}${index + 1}`,
        weekNumber: index + 1,
        startDate,
        endDate: new Date(Date.parse(startDate) + 6 * DAY_MS)
      }))
    })
    const place = (
      plan: ReturnType<typeof withWeeks>[],
      blocks: Array<{ id: string; durationWeeks: number }>,
      today = '2027-01-01'
    ) => {
      const placed = placeTimeline('2027-01-04', plan, blocks, new Date(today))
      const key = (day: Date) => day.toISOString().slice(5, 10)
      return {
        weeks: placed.blocks.map(({ weeks }) => weeks.map(({ start }) => key(start))),
        end: key(placed.end),
        isEndMoved: placed.isEndMoved,
        changed: placed.firstChangedDay && key(placed.firstChangedDay)
      }
    }
    // The third week came after a break, which the plan editor keeps.
    const a = withWeeks('a', 1, '2027-01-04', '2027-01-11', '2027-02-08')
    const b = withWeeks('b', 2, '2027-02-15')
    const added = { id: 'new-1', durationWeeks: 1 }

    it('starts a new block behind the last week', () => {
      expect(place([a], [a, added], '2027-02-08')).toEqual({
        weeks: [['01-04', '01-11', '02-08'], ['02-15']],
        end: '02-22',
        isEndMoved: true,
        changed: '02-15'
      })
    })

    it('moves nothing when only names change, also with blocks inside each other', () => {
      expect(place([a, b], [a, b], '2027-06-01')).toEqual({
        weeks: [['01-04', '01-11', '02-08'], ['02-15']],
        end: '02-22',
        isEndMoved: false,
        changed: null
      })
      const inside = withWeeks('c', 2, '2027-01-18')
      expect(place([a, inside], [a, inside])).toMatchObject({
        weeks: [['01-04', '01-11', '02-08'], ['01-18']],
        changed: null
      })
    })

    it('moves the later weeks for a longer or shorter block', () => {
      expect(place([a, b], [{ id: 'a', durationWeeks: 4 }, b]).weeks).toEqual([
        ['01-04', '01-11', '02-08', '02-15'],
        ['02-22']
      ])
      expect(place([a, b], [{ id: 'a', durationWeeks: 2 }, b]).weeks).toEqual([
        ['01-04', '01-11'],
        ['02-08']
      ])
      expect(
        place(
          [a, b, withWeeks('c', 3, '2027-02-22')],
          [
            { id: 'a', durationWeeks: 4 },
            { id: 'c', durationWeeks: 1 }
          ]
        ).weeks
      ).toEqual([['01-04', '01-11', '02-08', '02-15'], ['02-22']])
    })

    it('takes the break inside a block along to its new place', () => {
      expect(place([a, b], [b, a]).weeks).toEqual([['01-04'], ['01-11', '01-18', '02-15']])
    })
  })
})

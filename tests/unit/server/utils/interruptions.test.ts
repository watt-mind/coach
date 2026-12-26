import { describe, expect, it, vi } from 'vitest'
import {
  isIllOrInjured,
  loadInterruptions,
  namesDay
} from '../../../../server/utils/plans/interruptions'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

describe('namesDay', () => {
  // A Tuesday
  const date = '2026-03-17'

  it.each([
    'Long ride on Tuesdays',
    'am Dienstag',
    'el martes',
    'Szerdán és kedden is',
    'во вторник',
    '火曜日に走る',
    '周二可以',
    'on 2026-03-17'
  ])('finds the day in "%s"', (text) => {
    expect(namesDay(text, date)).toBe(true)
  })

  it('does not take another day or no words for it', () => {
    expect(namesDay('Ride on Thursday', date)).toBe(false)
    expect(namesDay(undefined, date)).toBe(false)
  })
})

describe('loadInterruptions', () => {
  it('reads the days of a note, and only illness and injury close them', async () => {
    const day = (value: string) => new Date(`${value}T00:00:00Z`)
    const findMany = vi.fn(async () => [
      { category: 'HOLIDAY', title: '', startDate: day('2026-03-16'), endDate: day('2026-03-22') },
      {
        category: 'SICK',
        title: '',
        startDate: day('2026-03-17'),
        // Intervals.icu names the day after the last one.
        endDate: day('2026-03-19'),
        source: 'intervals',
        rawJson: { end_date_local: '2026-03-19T00:00:00' }
      }
    ])

    const found = await loadInterruptions(
      { calendarNote: { findMany } } as any,
      'u',
      day('2026-03-16'),
      day('2026-03-22')
    )

    expect(['16', '17', '18', '19'].map((d) => isIllOrInjured(`2026-03-${d}`, found))).toEqual([
      false,
      true,
      true,
      false
    ])
  })
})

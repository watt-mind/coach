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

  it.each([
    'Not Tuesday',
    'I can’t train on Tuesdays',
    'No training on Monday, Tuesday or Friday',
    'Tuesday off',
    'Dienstags nicht',
    'Am Dienstag kein Training',
    'los martes no puedo',
    'pas le mardi',
    'Kedden nem érek rá',
    'martedì non posso',
    'niet op dinsdag',
    'во вторник не могу',
    'Вторник — выходной',
    '火曜日は走れない',
    '火曜は休み',
    '周二不行',
    'not on 2026-03-17'
  ])('keeps the day closed for "%s"', (text) => {
    expect(namesDay(text, date)).toBe(false)
  })

  it('reads a negation only within its sentence', () => {
    expect(namesDay('No intervals. Long ride on Tuesday!', date)).toBe(true)
    expect(namesDay('Not on Thursday\nRun on Tuesday', date)).toBe(true)
  })

  it('lets the first text that names the day decide', () => {
    expect(namesDay(['I can ride on Tuesday', 'Not on Tuesdays'], date)).toBe(true)
    expect(namesDay(['Not this Tuesday', 'Ride on Tuesdays'], date)).toBe(false)
    expect(namesDay(['Keep it easy', 'Ride on Tuesdays'], date)).toBe(true)
  })

  it('takes neither a frequency nor a similar word for a day', () => {
    expect(namesDay('每周二次', date)).toBe(false)
    expect(namesDay('средняя интенсивность', '2026-03-18')).toBe(false)
    expect(namesDay('в среду', '2026-03-18')).toBe(true)
  })

  it.each([
    'Long ride at the weekend',
    'am Wochenende',
    'el fin de semana',
    'le week-end',
    'hétvégén',
    'nel fine settimana',
    'in het weekend',
    'в выходные',
    '週末に',
    '周末可以'
  ])('finds both days in "%s"', (text) => {
    expect(['20', '21', '22'].map((d) => namesDay(text, `2026-03-${d}`))).toEqual([
      false,
      true,
      true
    ])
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

import { describe, expect, it, vi } from 'vitest'
import {
  adjustCalendarDate,
  getEndOfDayUTC,
  getEndOfLocalDateUTC,
  getStartOfDayUTC,
  getStartOfLocalDateUTC,
  parseCalendarDate,
  parseIsoDateOrTimestamp,
  resolveRelativeDateReference
} from './date'

vi.mock('./db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    }
  }
}))

describe('date utilities', () => {
  it('rejects impossible leap-year dates', () => {
    expect(parseCalendarDate('2026-02-29')).toBeNull()
    expect(parseCalendarDate('2024-02-29')).toBeInstanceOf(Date)
  })

  it('resolves yesterday without hallucinating Feb 29 on non-leap years', () => {
    const result = resolveRelativeDateReference('yesterday', 'Europe/Budapest', '2026-03-01')

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.resolvedDateString).toBe('2026-02-28')
    }
  })

  it.each([
    ['day after tomorrow', '2026-03-03'],
    ['the day before yesterday', '2026-02-27']
  ])('resolves "%s"', (reference, date) => {
    const result = resolveRelativeDateReference(reference, 'Europe/Budapest', '2026-03-01')

    expect(result.success && result.resolvedDateString).toBe(date)
  })

  it('resolves last night to yesterday with an evening hint', () => {
    const result = resolveRelativeDateReference('last night', 'Europe/Budapest', '2026-03-01')

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.resolvedDateString).toBe('2026-02-28')
      expect(result.assumedTimeOfDay).toBe('evening')
    }
  })

  it('supports simple day arithmetic from a base date', () => {
    const result = adjustCalendarDate('2026-03-01', -1)

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.resolvedDateString).toBe('2026-02-28')
    }
  })

  it('resolves bare weekday references to the next upcoming day', () => {
    const result = resolveRelativeDateReference('Saturday', 'Europe/Budapest', '2026-03-01')

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.resolvedDateString).toBe('2026-03-07')
    }
  })

  it('rolls bare weekday references to next week when the day already passed', () => {
    const result = resolveRelativeDateReference('Monday', 'Europe/Budapest', '2026-03-04')

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.resolvedDateString).toBe('2026-03-09')
    }
  })
})

describe('day bounds', () => {
  const date = new Date('2026-03-29T12:00:00Z')

  it('falls back to the UTC day for an invalid stored timezone', () => {
    expect(getStartOfDayUTC('Europe/Berln', date).toISOString()).toBe('2026-03-29T00:00:00.000Z')
    expect(getEndOfDayUTC('Europe/Berln', date).toISOString()).toBe('2026-03-29T23:59:59.999Z')
    expect(getStartOfLocalDateUTC('Europe/Berln', '2026-03-29').toISOString()).toBe(
      '2026-03-29T00:00:00.000Z'
    )
    expect(getEndOfLocalDateUTC('Europe/Berln', '2026-03-29').toISOString()).toBe(
      '2026-03-29T23:59:59.999Z'
    )
  })

  it('does not roll an impossible calendar day over to the next month', () => {
    expect(getStartOfLocalDateUTC('Europe/Berlin', '2026-02-30').getTime()).toBeNaN()
    expect(getEndOfLocalDateUTC('Europe/Berlin', '2026-02-30').getTime()).toBeNaN()
  })

  it('keeps DST-aware bounds for a valid timezone', () => {
    expect(getStartOfDayUTC('Europe/Berlin', date).toISOString()).toBe('2026-03-28T23:00:00.000Z')
    expect(getEndOfDayUTC('Europe/Berlin', date).toISOString()).toBe('2026-03-29T21:59:59.999Z')
  })
})

describe('parseIsoDateOrTimestamp', () => {
  it.each([
    ['2028-02-29', '2028-02-29T00:00:00.000Z'],
    ['2026-03-09T23:30:00Z', '2026-03-09T23:30:00.000Z'],
    ['2026-03-09T23:30:00.123456+00:00', '2026-03-09T23:30:00.123Z'],
    ['2026-03-09T23:30:00-05:00', '2026-03-10T04:30:00.000Z'],
    ['2026-03-09 08:15+0100', '2026-03-09T07:15:00.000Z']
  ])('reads %s', (value, iso) => {
    expect(parseIsoDateOrTimestamp(value)?.toISOString()).toBe(iso)
  })

  it.each([
    '2026-02-30',
    '2027-02-29',
    '2026-02-30T10:00:00Z',
    '2026-01-01junk',
    '2026-01-01T10:00:00Zjunk',
    '2026-01-01T99:00:00Z',
    'March 1 2026',
    ''
  ])('rejects %j', (value) => {
    expect(parseIsoDateOrTimestamp(value)).toBeNull()
  })
})

import { describe, expect, it, vi } from 'vitest'
import {
  adjustCalendarDate,
  getEndOfDayUTC,
  getStartOfDayUTC,
  parseCalendarDate,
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
  })

  it('keeps DST-aware bounds for a valid timezone', () => {
    expect(getStartOfDayUTC('Europe/Berlin', date).toISOString()).toBe('2026-03-28T23:00:00.000Z')
    expect(getEndOfDayUTC('Europe/Berlin', date).toISOString()).toBe('2026-03-29T21:59:59.999Z')
  })
})

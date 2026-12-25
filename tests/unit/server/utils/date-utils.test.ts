import { describe, it, expect } from 'vitest'
import {
  buildZonedDateTimeFromUtcDate,
  getTimestampDateKey,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  formatDateUTC,
  formatStoredDay,
  formatUserDate,
  parseDateTimeInTimezone
} from '../../../../server/utils/date'

describe('Date Utilities', () => {
  describe('buildZonedDateTimeFromUtcDate', () => {
    // 2026-02-11 UTC Midnight
    const baseDate = new Date('2026-02-11T00:00:00Z')

    it('should correctly handle Australian Eastern Daylight Time (UTC+11)', () => {
      const time = '12:30'
      const timezone = 'Australia/Melbourne'

      const result = buildZonedDateTimeFromUtcDate(baseDate, time, timezone)

      // 12:30 in Melbourne (UTC+11) is 01:30 UTC
      expect(result.toISOString()).toBe('2026-02-11T01:30:00.000Z')
    })

    it('should correctly handle US Eastern Standard Time (UTC-5)', () => {
      const time = '12:30'
      const timezone = 'America/New_York'

      const result = buildZonedDateTimeFromUtcDate(baseDate, time, timezone)

      // 12:30 in New York (UTC-5) is 17:30 UTC
      expect(result.toISOString()).toBe('2026-02-11T17:30:00.000Z')
    })

    it('should correctly handle US Pacific Standard Time (UTC-8)', () => {
      const time = '12:30'
      const timezone = 'America/Los_Angeles'

      const result = buildZonedDateTimeFromUtcDate(baseDate, time, timezone)

      // 12:30 in LA (UTC-8) is 20:30 UTC
      expect(result.toISOString()).toBe('2026-02-11T20:30:00.000Z')
    })

    it('should use fallback values if time is missing or invalid', () => {
      const timezone = 'UTC'
      const result = buildZonedDateTimeFromUtcDate(baseDate, null, timezone, 14, 45)

      expect(result.toISOString()).toBe('2026-02-11T14:45:00.000Z')
    })

    it('should handle midnight correctly', () => {
      const time = '00:00'
      const timezone = 'UTC'
      const result = buildZonedDateTimeFromUtcDate(baseDate, time, timezone)

      expect(result.toISOString()).toBe('2026-02-11T00:00:00.000Z')
    })

    it('should handle 11:59 PM correctly', () => {
      const time = '23:59'
      const timezone = 'UTC'
      const result = buildZonedDateTimeFromUtcDate(baseDate, time, timezone)

      expect(result.toISOString()).toBe('2026-02-11T23:59:00.000Z')
    })
  })

  describe('getTimestampDateKey', () => {
    it('should group an evening EST workout under the prior local day', () => {
      const result = getTimestampDateKey(new Date('2026-03-08T01:00:55.000Z'), 'America/New_York')

      expect(result).toBe('2026-03-07')
    })

    it('should group a Sydney morning workout under the next local day', () => {
      const result = getTimestampDateKey(new Date('2026-02-16T18:55:11.000Z'), 'Australia/Sydney')

      expect(result).toBe('2026-02-17')
    })
  })

  describe('formatUserDate', () => {
    it('formats an instant on the athlete local calendar day', () => {
      const trialEnd = new Date('2026-07-18T00:30:00.000Z')

      expect(formatUserDate(trialEnd, 'America/Los_Angeles', 'EEEE, MMMM d')).toBe(
        'Friday, July 17'
      )
      expect(formatUserDate(trialEnd, 'Europe/Budapest', 'EEEE, MMMM d')).toBe('Saturday, July 18')
    })
  })

  describe('calendar grid local date bounds', () => {
    it('includes late-morning Pacific workouts on the last visible May grid day', () => {
      const timezone = 'America/Los_Angeles'
      const calendarEnd = new Date(Date.UTC(2026, 4, 31))
      const rangeEnd = getEndOfLocalDateUTC(timezone, formatDateUTC(calendarEnd, 'yyyy-MM-dd'))
      const workoutDate = new Date('2026-05-31T14:06:27.000Z')

      expect(workoutDate.getTime()).toBeLessThanOrEqual(rangeEnd.getTime())
    })

    it('starts the fetch range at the local start of the first visible grid day', () => {
      const timezone = 'America/Los_Angeles'
      const calendarStart = new Date(Date.UTC(2026, 3, 27))
      const rangeStart = getStartOfLocalDateUTC(
        timezone,
        formatDateUTC(calendarStart, 'yyyy-MM-dd')
      )

      expect(rangeStart.toISOString()).toBe('2026-04-27T07:00:00.000Z')
    })
  })

  describe('parseDateTimeInTimezone', () => {
    it('treats naive local datetime strings as wall-clock time in the user timezone', () => {
      const result = parseDateTimeInTimezone('2026-03-24 12:15:56', 'Europe/Brussels')

      expect(result?.toISOString()).toBe('2026-03-24T11:15:56.000Z')
    })

    it('anchors time-only strings to the supplied local calendar date', () => {
      const result = parseDateTimeInTimezone(
        '16:00',
        'Europe/Brussels',
        new Date('2026-03-24T00:00:00.000Z')
      )

      expect(result?.toISOString()).toBe('2026-03-24T15:00:00.000Z')
    })

    it.each([
      ['7:30', '2026-03-24T06:30:00.000Z'],
      ['25:00', undefined],
      ['2026-03-24 25:00', undefined]
    ])('reads %s as %s', (value, expected) => {
      const day = new Date('2026-03-24T00:00:00.000Z')
      expect(parseDateTimeInTimezone(value, 'Europe/Brussels', day)?.toISOString()).toBe(expected)
    })
  })
})

describe('formatStoredDay', () => {
  it.each([
    ['UTC midnight', '2026-07-20T00:00:00Z', 'America/Los_Angeles'],
    ['local end of day', '2026-07-21T06:59:59Z', 'America/Los_Angeles'],
    ['local midnight', '2026-07-19T22:00:00Z', 'Europe/Budapest']
  ])('reads the intended day from %s', (_name, stored, timezone) => {
    expect(formatStoredDay(new Date(stored), timezone)).toBe('2026-07-20')
  })
})

describe('period starts for an invalid stored timezone', () => {
  const date = new Date('2026-03-15T12:00:00Z')

  it('falls back to a valid date', async () => {
    const { getStartOfDaysAgoUTC, getStartOfYearUTC } =
      await import('../../../../server/utils/date')

    expect(getStartOfDaysAgoUTC('Mars/Base', 7, date).getTime()).not.toBeNaN()
    expect(getStartOfYearUTC('Mars/Base', date).getTime()).not.toBeNaN()
  })
})

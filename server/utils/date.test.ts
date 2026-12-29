import { execFileSync } from 'node:child_process'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  adjustCalendarDate,
  buildZonedDateTimeFromUtcDate,
  getEndOfDayUTC,
  getEndOfLocalDateUTC,
  getStartOfDayUTC,
  getStartOfDaysAgoUTC,
  getStartOfYearUTC,
  getUserLocalDate,
  getStartOfLocalDateUTC,
  parseCalendarDate,
  parseIsoDateOrTimestamp,
  parseWellnessDay,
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

  it('reads a wellness day with the year of the Thai calendar', () => {
    const day = new Date('2026-06-12T00:00:00Z')
    expect(parseWellnessDay('2569-06-12', 'Asia/Bangkok')).toEqual(day)
    expect(parseWellnessDay('2569-06-11T23:30:00Z', 'Asia/Bangkok')).toEqual(day)
    expect(parseWellnessDay('2567-02-29', 'UTC')).toEqual(new Date('2024-02-29T00:00:00Z'))
    expect(parseWellnessDay('2026-06-12', 'UTC')).toEqual(day)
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

  it('starts at the first instant of a day that skips midnight', () => {
    const zone = 'America/Santiago'
    const first = new Date('2027-09-05T04:00:00Z')
    expect(getStartOfLocalDateUTC(zone, '2027-09-05')).toEqual(first)
    expect(getStartOfDayUTC(zone, new Date('2027-09-05T15:00Z'))).toEqual(first)
    expect(getStartOfDaysAgoUTC(zone, 6, new Date('2027-09-11T15:00Z'))).toEqual(first)
  })

  it('includes both occurrences of the last hour before the clocks go back', () => {
    const zone = 'America/Santiago'
    const last = new Date('2027-04-04T03:59:59.999Z')
    expect(getEndOfLocalDateUTC(zone, '2027-04-03')).toEqual(last)
    expect(getEndOfDayUTC(zone, new Date('2027-04-04T03:30Z'))).toEqual(last)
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

describe('week days and offsets (CW-1496)', () => {
  // 2026-12-23 is a Wednesday
  it.each([
    ['this Sunday', '2026-12-27'],
    ['this Monday', '2026-12-21'],
    ['next Sunday', '2026-12-27'],
    ['last Sunday', '2026-12-20']
  ])('resolves "%s" in a week that starts on Monday', (reference, date) => {
    const result = resolveRelativeDateReference(reference, 'UTC', '2026-12-23')
    expect(result.success && result.resolvedDateString).toBe(date)
  })

  it('adds a day across the clock change of the server', () => {
    const serverZone = process.env.TZ
    process.env.TZ = 'Europe/Berlin'
    try {
      const result = adjustCalendarDate('2026-03-29', 1)
      expect(result.success && result.resolvedDateString).toBe('2026-03-30')
    } finally {
      if (serverZone === undefined) delete process.env.TZ
      else process.env.TZ = serverZone
    }
  })
})

describe('a Los Angeles host on the US clock change', () => {
  let result: { scheduled: string; clock: string }

  beforeAll(() => {
    // Changing TZ in a Vitest worker thread does not change Node's local clock.
    const script = `
      import { buildZonedDateTimeFromUtcDate, formatUserTime } from './server/utils/date.ts'
      const zone = 'Europe/Budapest'
      const scheduled = buildZonedDateTimeFromUtcDate(new Date('2027-03-14'), '02:30', zone)
      const clock = formatUserTime(new Date('2027-03-14T01:30Z'), zone)
      console.log(JSON.stringify({ scheduled, clock }))
    `
    const output = execFileSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      {
        env: { ...process.env, TZ: 'America/Los_Angeles' },
        encoding: 'utf8'
      }
    )
    result = JSON.parse(output)
  })

  it('preserves the entered time when building a scheduled instant', () => {
    expect(new Date(result.scheduled)).toEqual(new Date('2027-03-14T01:30Z'))
  })

  it('preserves the local time of a recorded instant', () => {
    expect(result.clock).toBe('02:30')
  })
})

it('uses the UTC calendar year and day for an unknown zone at New Year', () => {
  const zone = 'Europe/Berln'
  const now = new Date('2027-01-01T00:30Z')
  const first = new Date('2027-01-01')
  expect(getStartOfYearUTC(zone, now)).toEqual(first)
  expect(getUserLocalDate(zone, now)).toEqual(first)
  expect(getStartOfDayUTC(zone, now)).toEqual(first)
  expect(getEndOfDayUTC(zone, now)).toEqual(new Date('2027-01-01T23:59:59.999Z'))
})

it('resolves 24:00 to the next local midnight and rejects later hours', () => {
  const day = new Date('2026-12-31')
  const at = (time: string) => buildZonedDateTimeFromUtcDate(day, time, 'Europe/Budapest')
  expect(at('24:00')).toEqual(new Date('2026-12-31T23:00Z'))
  expect(at('24:30').getTime()).toBeNaN()
  expect(at('25:00').getTime()).toBeNaN()
})

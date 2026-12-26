import { describe, expect, it } from 'vitest'
import { parseIntervalsActivityDate } from '../../../../server/utils/intervals-dates'
import { calculateCoastingStats } from '../../../../server/utils/interval-detection'
import { extractFitStreams } from '../../../../server/utils/fit'
import { generateGPX, getGpxStartTime } from '../../../../server/utils/gpx-export'

describe('the date of an Intervals.icu activity', () => {
  const local = '2026-06-06T00:30:00'
  const parse = (activity: object, timezone?: string) =>
    parseIntervalsActivityDate(activity, timezone)?.toISOString()

  it("reads a local time in the athlete's time zone", () => {
    expect(parse({ start_date_local: local }, 'America/New_York')).toBe('2026-06-06T04:30:00.000Z')
  })

  it("prefers the activity's time zone", () => {
    expect(
      parse({ start_date_local: local, timezone: 'Europe/Budapest' }, 'America/New_York')
    ).toBe('2026-06-05T22:30:00.000Z')
  })

  it('keeps an absolute time', () => {
    expect(
      parse({ start_date: '2026-06-06T04:30:00Z', start_date_local: local }, 'Europe/Budapest')
    ).toBe('2026-06-06T04:30:00.000Z')
  })
})

describe('coasting', () => {
  const times = [0, 5, 10, 15, 20, 25, 620, 625]
  const power = [200, 0, 0, 0, 200, 0, 0, 200]

  it('counts the recorded seconds without a cadence stream and leaves out pauses', () => {
    expect(calculateCoastingStats(times, power, [], [])).toEqual({
      totalTime: 25,
      percentTime: 62.5,
      eventCount: 3
    })
  })
})

describe('GPX export of a FIT recording', () => {
  it('keeps coordinates of exactly zero', () => {
    const streams = extractFitStreams([
      { timestamp: new Date(0), elapsed_time: 0, position_lat: 0, position_long: 6.5 }
    ])

    expect(streams.latlng).toEqual([[0, 6.5]])
  })

  it('keeps the recorded times and leaves out missing heart rate', () => {
    const sessionStart = new Date('2026-06-01T08:00:00.000Z')
    const start = getGpxStartTime(sessionStart, '2026-06-01T08:00:10.000Z')
    const gpx = generateGPX('Run', start, [[0, 6.5]], [0], [], [0])

    expect(gpx).toContain('<time>2026-06-01T08:00:10.000Z</time>\n')
    expect(gpx).not.toContain('gpxtpx:hr')
  })

  it('follows a workout that was moved', () => {
    const moved = new Date('2026-06-03T08:00:00.000Z')

    expect(getGpxStartTime(moved, '2026-06-01T08:00:10.000Z')).toBe(moved)
  })

  it('starts at the time the athlete corrected, even within the hour (CW-1441)', () => {
    const corrected = new Date('2026-06-01T08:30:00.000Z')
    expect(getGpxStartTime(corrected, '2026-06-01T08:00:10.000Z', ['date'])).toBe(corrected)
  })
})

import { describe, expect, it } from 'vitest'
import { hasIntervalSection, hasZoneSection } from '../../../app/utils/workout-sections'
import { extractFitStreams } from '../../../server/utils/fit'

describe('workout stream sections (CW-1277)', () => {
  it.each(['garmin', 'strava', 'withings', 'wahoo'])(
    'shows them for a %s recording with streams',
    (source) => {
      // What the Garmin and file imports store for a run recorded with heart rate only
      const streams = extractFitStreams([
        { timestamp: new Date(0), elapsed_time: 0, heart_rate: 120 },
        { timestamp: new Date(1000), elapsed_time: 1, heart_rate: 150 }
      ])
      expect(hasIntervalSection({ source, streams })).toBe(true)
      expect(hasZoneSection({ source, streams })).toBe(true)
    }
  )

  it('shows none without streams', () => {
    for (const workout of [{}, { streams: null }, { streams: extractFitStreams([]) }]) {
      expect(hasIntervalSection(workout)).toBe(false)
      expect(hasZoneSection(workout)).toBe(false)
    }
  })

  it('shows intervals but no zones for a recording with speed only', () => {
    const workout = { streams: { time: [0, 1], velocity: [3, 3], heartrate: [], watts: [] } }
    expect(hasIntervalSection(workout)).toBe(true)
    expect(hasZoneSection(workout)).toBe(false)
  })

  it('shows zones but no intervals for zone times alone', () => {
    const workout = { streams: { time: null, heartrate: [], hrZoneTimes: [60, 120] } }
    expect(hasZoneSection(workout)).toBe(true)
    expect(hasIntervalSection(workout)).toBe(false)
  })
})

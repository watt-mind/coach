import { describe, expect, it } from 'vitest'
import { calculateLapSplits } from '../pacing'
import { getLapMetricValues, withAthleteSplits } from './lap-metrics'

// 10 m/s for 250 s: two full kilometres and a 500 m rest
const time = Array.from({ length: 251 }, (_, index) => index)
const distance = time.map((second) => second * 10)
const lapSplits = calculateLapSplits(time, distance)
const byLap = (values: number[]) =>
  time.map((second) => values[second <= 100 ? 0 : second <= 200 ? 1 : 2])

describe('getLapMetricValues', () => {
  it('reads duration and distance from the stored laps', () => {
    expect(getLapMetricValues({ lapSplits }, 'duration')).toEqual([100, 100, 50])
    expect(getLapMetricValues({ lapSplits }, 'distance')).toEqual([1000, 1000, 500])
  })

  it('averages power and heart rate per lap from the streams', () => {
    const streams = {
      lapSplits,
      time,
      watts: byLap([200, 250, 0]),
      heartrate: byLap([120, 150, 160]).map((value, index) => (index % 2 ? 0 : value))
    }

    expect(getLapMetricValues(streams, 'avgPower')).toEqual([200, 250, 0])
    expect(getLapMetricValues(streams, 'avgHr')).toEqual([120, 150, 160])
  })

  it('leaves the short rest after the last lap out of it', () => {
    // Two kilometres and 50 m, which are no lap of their own
    const seconds = Array.from({ length: 206 }, (_, index) => index)
    const laps = calculateLapSplits(
      seconds,
      seconds.map((second) => second * 10)
    )
    const watts = seconds.map((second) => (second <= 200 ? 200 : 900))

    expect(laps).toHaveLength(2)
    expect(getLapMetricValues({ lapSplits: laps, time: seconds, watts }, 'avgPower')).toEqual([
      200, 200
    ])
  })

  it('ignores a strap spike and a missing provider average when calculating lap pulse', () => {
    const streams = {
      lapSplits: [{ time: 10, averageHeartRate: 0 }, { time: 10 }],
      time: [0, 5, 10, 15, 20],
      heartrate: [140, 255, 140, 150, 255]
    }
    expect(getLapMetricValues(streams, 'avgHr')).toEqual([140, 150])
  })

  it('prefers an average stored with the lap', () => {
    const splits = [
      { lap: 1, time: 100, avgPower: 210 },
      { lap: 2, time: 100, avgPower: null }
    ]
    const streams = { lapSplits: splits, time, watts: byLap([200, 250, 250]) }

    expect(getLapMetricValues(streams, 'avgPower')).toEqual([210, 250])
  })

  it('leaves the time without a power meter out of the average', () => {
    const watts = byLap([200, 250, 250]).map((value, i) => (i >= 50 && i < 100 ? 0 : value))
    const extrasMeta = { powerReadings: { gaps: [[time[50], time[99]]] } }

    expect(getLapMetricValues({ lapSplits, time, watts, extrasMeta }, 'avgPower')[0]).toBe(200)
  })

  it('returns nothing instead of zeros when the data is missing', () => {
    expect(getLapMetricValues({ lapSplits, time }, 'avgPower')).toEqual([])
    expect(getLapMetricValues({ lapSplits, time, heartrate: time.map(() => 0) }, 'avgHr')).toEqual(
      []
    )
    expect(getLapMetricValues(null, 'duration')).toEqual([])
  })
})

describe('a workout without a recorded stream', () => {
  const rawJson = {
    splits_metric: [
      { distance: 1000, moving_time: 300, average_heartrate: 140 },
      { distance: 1000, moving_time: 290, average_heartrate: 150 }
    ]
  }

  it.each([
    ['avgHr', [140, 150]],
    ['duration', [300, 290]],
    ['distance', [1000, 1000]],
    ['avgPower', []]
  ] as const)("reads %s from the provider's splits", (field, expected) => {
    const laps = withAthleteSplits({ type: 'Run', rawJson }, 'Kilometers')
    expect(getLapMetricValues(laps, field)).toEqual(expected)
  })

  it('has no laps without provider splits', () => {
    expect(getLapMetricValues(withAthleteSplits({ rawJson: {} }), 'duration')).toEqual([])
  })
})

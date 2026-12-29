import { describe, expect, it } from 'vitest'
import {
  calculateHeartRateRecovery,
  calculateRecoveryRateTrend
} from '../../../../server/utils/interval-detection'
import { buildWorkoutAnalysisData } from '../../../../server/utils/services/workout-analysis-prompt'
import {
  buildWorkoutAnalysisFactsV2,
  formatActualIntervalsForPrompt,
  resolveIntervalRefs
} from '../../../../server/utils/workout-analysis-facts'
import { analyzeWorkoutIntervals } from '../../../../server/utils/workout-interval-analysis'

const fill = (length: number, value: number) => Array<number>(length).fill(value)
const seconds = (length: number) => Array.from({ length }, (_, i) => i)
const analyze = (workout: object, sportSettings: object | null = null, shownFtp = 200) =>
  analyzeWorkoutIntervals({ type: 'Ride', ...workout }, sportSettings, {}, { shownFtp }) as any
const factsOf = (workout: object, sportSettings: object | null = null) =>
  buildWorkoutAnalysisFactsV2({ workout: { type: 'Ride', ...workout }, sportSettings })

describe('a power meter that was off (CW-1463)', () => {
  const streams = {
    time: seconds(780),
    watts: [...fill(60, 300), ...fill(720, 0)],
    velocity: fill(780, 8),
    extrasMeta: { powerReadings: { gaps: [[60, 779]] } }
  }

  it('is neither coasting nor recovery', () => {
    const { advanced, chartData } = analyze({ streams })
    expect(advanced.coasting).toEqual({ totalTime: 0, percentTime: 0, eventCount: 0 })
    expect(advanced.wPrime.wPrimeBalance[59]).toBe(14000)
    expect(advanced.wPrime.wPrimeBalance.slice(60)).toEqual(fill(720, null as any))
    expect(chartData.wPrime.at(-1)).toBeNull()
    expect(advanced.surges[0].cost_avg_power).toBeNull()
  })

  it('is no coasting either when the cadence comes from the same meter', () => {
    const cadence = [...fill(60, 90), ...fill(720, 0)]
    expect(analyze({ streams: { ...streams, cadence } }).advanced.coasting.totalTime).toBe(0)
  })

  it('still counts recorded zeros', () => {
    const { advanced } = analyze({ streams: { ...streams, extrasMeta: null } })
    expect(advanced.coasting.totalTime).toBe(720)
    expect(advanced.wPrime.wPrimeBalance.at(-1)).toBeGreaterThan(14000)
  })
})

describe('time in zones of the analysis (CW-1463)', () => {
  const powerZones = [
    { name: 'Z1', min: 0, max: 110 },
    { name: 'Z2', min: 111, max: 150 },
    { name: 'Z3', min: 151, max: 200 },
    { name: 'Z4', min: 201, max: 400 }
  ]

  it('leaves out the time without a power reading', () => {
    const { zones } = factsOf(
      {
        streams: {
          time: seconds(1200),
          watts: [...fill(400, 250), ...fill(800, 0)],
          extrasMeta: { powerReadings: { gaps: [[400, 1199]] } }
        }
      },
      { powerZones, ftp: 200 }
    ).performanceSignals
    expect(zones).toMatchObject({ dominantPowerZone: 'Z4', timeAboveThresholdPct: 100 })
  })

  it('weighs each reading by the seconds it covers', () => {
    const time = [...seconds(60), ...Array.from({ length: 40 }, (_, i) => 64 + i * 5)]
    const watts = [...fill(60, 100), ...fill(40, 300)]
    const { zones } = factsOf(
      { streams: { time, watts } },
      { powerZones, ftp: 200 }
    ).performanceSignals
    expect(zones).toMatchObject({ dominantPowerZone: 'Z4', timeAboveThresholdPct: 76.9 })
  })
})

it('works out missing power summaries for the prompt by time', () => {
  const data = buildWorkoutAnalysisData({
    type: 'Ride',
    streams: {
      time: Array.from({ length: 24 }, (_, i) => i * 5),
      watts: [...fill(12, 100), ...fill(12, 300)]
    }
  })
  expect(data.avg_power).toBe(197)
  expect(data.normalized_power).toBeGreaterThan(230)
})

it('finds the same intervals for the page and the analysis after the FTP has changed', () => {
  const workout = {
    type: 'Ride',
    ftp: 200,
    durationSec: 1200,
    streams: { time: seconds(1200), watts: fill(1200, 160) }
  }
  const sportSettings = { ftp: 250 }
  const page = analyze(workout, sportSettings).intervals.map(({ type }: any) => type)
  const data = buildWorkoutAnalysisData(workout, { sportSettings })
  expect(data.intervals.map(({ type }: any) => type)).toEqual(page)
  expect(page).toEqual(['WORK'])
})

it('measures a run by the FTP for running, not by one of cycling that is stored with it', () => {
  const settings = { ftp: 350 }
  const ftpOf = (workout: object) => resolveIntervalRefs({ ftp: 250, ...workout }, settings).ftp
  expect(ftpOf({ type: 'Run', source: 'garmin' })).toBe(350)
  expect(ftpOf({ type: 'Run', source: 'intervals' })).toBe(250)
  expect(ftpOf({ type: 'Ride', source: 'garmin' })).toBe(250)
})

describe('cadence of a run with a walk (CW-1463)', () => {
  const laps = [
    { type: 'WORK', moving_time: 120, average_cadence: 160 },
    { type: 'RECOVERY', moving_time: 60, average_cadence: 100 }
  ]
  const run = (cadence: number[] | null, scale = 1) => ({
    type: 'Run',
    durationSec: 180,
    streams: cadence && { time: seconds(180), cadence },
    rawJson: {
      icu_intervals: laps.map((lap) => ({ ...lap, average_cadence: lap.average_cadence * scale }))
    }
  })
  const recorded = [...fill(120, 160), ...fill(60, 100)]

  it.each([
    ['in steps per minute', run(recorded)],
    [
      'per leg',
      run(
        recorded.map((value) => value / 2),
        0.5
      )
    ],
    ['without a cadence stream', run(null)]
  ])('has one convention for all laps: %s', (_name, workout) => {
    const data = buildWorkoutAnalysisData(workout)
    expect(data.intervals.map((lap: any) => lap.avg_cadence)).toEqual([160, 100])
    expect(data.recovery_interval_summary.avg_cadence).toBe(100)
    expect(formatActualIntervalsForPrompt(workout)).toContain('100spm')
  })
})

it('takes no recovery from a spike of the heart rate sensor', () => {
  const time = seconds(120)
  const hr = fill(120, 150)
  hr[20] = 255
  expect(calculateHeartRateRecovery(time, hr)).toMatchObject({ peakHr: 150, drops: 0 })
  const work = { type: 'WORK', start_index: 0, end_index: 20 } as any
  expect(calculateRecoveryRateTrend(time, hr, [work])).toMatchObject([{ peakHr: 150, drop60s: 0 }])
})

it('measures decoupling after the warm-up, on the page and in the analysis', () => {
  const workout = {
    durationSec: 3600,
    streams: {
      time: seconds(3600),
      watts: fill(3600, 200),
      heartrate: [...fill(600, 100), ...fill(3000, 150)]
    }
  }
  expect(analyze(workout).advanced.decoupling).toBeCloseTo(0)
  expect(factsOf(workout).performanceSignals.decoupling.effective).toBeCloseTo(0)

  const drifting = {
    ...workout,
    streams: { ...workout.streams, heartrate: [...fill(2100, 140), ...fill(1500, 154)] }
  }
  const { effective } = factsOf(drifting).performanceSignals.decoupling
  expect(effective).toBe(9.1)
  expect(analyze(drifting).advanced.decoupling).toBeCloseTo(effective!, 1)
})

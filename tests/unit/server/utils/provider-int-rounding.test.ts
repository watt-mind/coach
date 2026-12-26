import { describe, expect, it } from 'vitest'
import { roundOptionalInt } from '../../../../server/utils/number'
import { normalizeRouvyActivity } from '../../../../server/utils/rouvy'
import { normalizeStravaActivity } from '../../../../server/utils/strava'
import { normalizeIntervalsWorkout } from '../../../../server/utils/intervals'
import { normalizeWithingsWorkout } from '../../../../server/utils/withings'
import { mergeYazioNutritionWithExisting } from '../../../../server/utils/yazio'

describe('roundOptionalInt', () => {
  it('rounds finite numbers and keeps absent or non-finite values null', () => {
    expect(roundOptionalInt(63.125)).toBe(63)
    expect(roundOptionalInt(63.6)).toBe(64)
    expect(roundOptionalInt(0)).toBe(0)
    expect(roundOptionalInt(undefined)).toBeNull()
    expect(roundOptionalInt(null)).toBeNull()
    expect(roundOptionalInt(Number.NaN)).toBeNull()
    expect(roundOptionalInt(Number.POSITIVE_INFINITY)).toBeNull()
  })
})

describe('normalizeRouvyActivity', () => {
  it('handles missing sensor aggregates without throwing or writing NaN/0 for absent fields', () => {
    const normalized = normalizeRouvyActivity(
      {
        activityId: 'rouvy-1',
        activityType: 'ride' as any,
        sessionId: null,
        routeId: 'r1',
        workoutId: null,
        activityTitle: 'No HR Ride',
        startDateUTC: '2026-07-01T08:00:00Z',
        hourOffset: 0,
        elapsedTimeSeconds: 3600.4,
        movingTimeSeconds: 3540.7,
        distanceMeters: 42195.5,
        elevationGainMeters: 512.6,
        energyKcal: 845.4,
        normalizedPowerWatts: undefined as any,
        trainingStressScore: 72.3,
        intensityFactor: 0.84,
        aggregates: {
          powerWatts: { min: 0, max: 520.6, avg: 214.4 },
          heartRateBPM: null,
          cadenceRPM: undefined,
          speedMetersPerSecond: { min: 0, max: 14.2, avg: 9.85 }
        }
      } as any,
      'user-1'
    )

    expect(normalized).toMatchObject({
      durationSec: 3541,
      distanceMeters: 42195.5,
      elevationGain: 513,
      averageWatts: 214,
      maxWatts: 521,
      normalizedPower: null,
      weightedAvgWatts: null,
      averageHr: null,
      maxHr: null,
      averageCadence: null,
      maxCadence: null,
      averageSpeed: 9.85,
      tss: 72.3,
      intensity: 0.84,
      calories: 845
    })
  })
})

describe('provider Int rounding while preserving Float columns', () => {
  it('rounds Int columns in Strava, Intervals.icu, Withings, and Yazio without rounding Floats', () => {
    const stravaRide = {
      id: 1,
      name: 'Ride',
      sport_type: 'Ride',
      type: 'Ride',
      start_date: '2026-07-01T08:00:00Z',
      moving_time: 3600.6,
      elapsed_time: 3700.4,
      distance: 40123.4,
      total_elevation_gain: 450.7,
      average_speed: 8.75,
      max_watts: 612.8,
      suffer_score: 54.6,
      perceived_exertion: 7.4,
      calories: 912.6,
      average_temp: 21.5
    } as any
    const strava = normalizeStravaActivity(stravaRide, 'user-1')
    expect(
      normalizeStravaActivity({ ...stravaRide, suffer_score: 400 } as any, 'user-1').trimp
    ).toBeNull()
    expect(strava).toMatchObject({
      durationSec: 3601,
      elapsedTimeSec: 3700,
      distanceMeters: 40123.4,
      elevationGain: 451,
      averageSpeed: 8.75,
      maxWatts: 613,
      trimp: 55,
      rpe: 7,
      calories: 913,
      avgTemp: 21.5
    })

    const intervals = normalizeIntervalsWorkout(
      {
        id: 'i-1',
        start_date: '2026-07-01T08:00:00Z',
        name: 'Tempo',
        type: 'Ride',
        moving_time: 3600.4,
        elapsed_time: 3650.6,
        distance: 35000.5,
        icu_average_watts: 224.6,
        max_watts: 580.4,
        normalized_power: 235.7,
        icu_weighted_avg_watts: 235.7,
        trimp: 88.6,
        icu_ftp: 265.4,
        calories: 810.7,
        icu_training_load: 64.5,
        average_speed: 9.72
      } as any,
      'user-1'
    )
    expect(intervals).toMatchObject({
      durationSec: 3600,
      elapsedTimeSec: 3651,
      distanceMeters: 35000.5,
      averageWatts: 225,
      maxWatts: 580,
      normalizedPower: 236,
      weightedAvgWatts: 236,
      trimp: 89,
      ftp: 265,
      calories: 811,
      trainingLoad: 64.5,
      averageSpeed: 9.72
    })

    const withings = normalizeWithingsWorkout(
      {
        id: 7,
        category: 2,
        startdate: 1751356800,
        enddate: 1751360400,
        data: {
          distance: 10250.5,
          elevation: 120.7,
          calories: 612.4,
          manual_calories: 10.4,
          hr_average: 152.6,
          hr_max: 178.4,
          algo_pause_duration: 12.6
        }
      } as any,
      'user-1'
    )
    expect(withings).toMatchObject({
      durationSec: 3587,
      distanceMeters: 10250.5,
      elevationGain: 121,
      calories: 623,
      averageHr: 153,
      maxHr: 178
    })

    const mergedYazio = mergeYazioNutritionWithExisting(
      {
        date: new Date('2026-07-01T00:00:00Z'),
        breakfast: [
          {
            id: 'y1',
            source: 'yazio',
            product_name: 'Oats',
            calories: 412.6,
            protein: 14.3,
            carbs: 62.7,
            fat: 8.2
          }
        ],
        lunch: null,
        dinner: null,
        snacks: null,
        waterMl: 500
      },
      {
        date: new Date('2026-07-01T00:00:00Z'),
        breakfast: [],
        lunch: null,
        dinner: null,
        snacks: null,
        waterMl: null
      }
    )
    expect(mergedYazio.calories).toBe(413)
    expect(mergedYazio.protein).toBe(14.3)
    expect(mergedYazio.carbs).toBe(62.7)
  })
})

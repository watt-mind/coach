import { describe, it, expect } from 'vitest'
import {
  useZoneDistribution,
  type ZoneDistributionWorkout
} from '~/composables/useZoneDistribution'

describe('useZoneDistribution', () => {
  it('should return initial distribution for empty workouts', () => {
    const distribution = useZoneDistribution([])
    expect(distribution.every((z) => z.duration === 0)).toBe(true)
    expect(distribution.some((z) => z.name === 'Strength')).toBe(true)
  })

  it('should calculate duration for workouts with steps (power)', () => {
    const workouts: ZoneDistributionWorkout[] = [
      {
        structuredWorkout: {
          steps: [
            { duration: 600, power: 0.5 }, // Z1 (0-0.55)
            { duration: 600, power: 0.7 } // Z2 (0.55-0.75)
          ]
        }
      }
    ]
    const distribution = useZoneDistribution(workouts)
    expect(distribution.find((z) => z.name === 'Z1')?.duration).toBe(600)
    expect(distribution.find((z) => z.name === 'Z2')?.duration).toBe(600)
  })

  it('should count WeightTraining workouts in Strength zone', () => {
    const workouts: ZoneDistributionWorkout[] = [
      {
        type: 'WeightTraining',
        durationSec: 3600,
        structuredWorkout: {
          exercises: [{ name: 'Squat' } as object]
        }
      }
    ]
    const distribution = useZoneDistribution(workouts)

    expect(distribution.find((z) => z.name === 'Strength')?.duration).toBe(3600)
  })

  it('should count Gym workouts in Strength zone', () => {
    const workouts: ZoneDistributionWorkout[] = [
      {
        type: 'Gym',
        durationSec: 1800
      }
    ]
    const distribution = useZoneDistribution(workouts)

    expect(distribution.find((z) => z.name === 'Strength')?.duration).toBe(1800)
  })

  it('should fallback to structuredWorkout.duration if durationSec is 0', () => {
    const workouts: ZoneDistributionWorkout[] = [
      {
        type: 'WeightTraining',
        durationSec: 0,
        structuredWorkout: {
          duration: 1200 // 20 mins
        }
      }
    ]
    const distribution = useZoneDistribution(workouts)
    expect(distribution.find((z) => z.name === 'Strength')?.duration).toBe(1200)
  })

  const minutes = (workout: ZoneDistributionWorkout) =>
    Object.fromEntries(
      useZoneDistribution([workout])
        .filter((zone) => zone.duration > 0)
        .map((zone) => [zone.name, zone.duration / 60])
    )

  it('counts range targets and the steps of a repeat', () => {
    const steps = [
      { durationSeconds: 600, power: { range: { start: 0.4, end: 0.6 }, units: '%' } },
      {
        reps: 5,
        steps: [
          { durationSeconds: 180, power: { range: { start: 1.06, end: 1.14 }, units: '%' } },
          { type: 'Rest', durationSeconds: 180, power: { value: 50, units: '%' } }
        ]
      }
    ]
    expect(minutes({ type: 'Ride', structuredWorkout: { steps } })).toEqual({ Z1: 25, Z5: 15 })
  })

  it('uses the zones of the metric, saved with the structure', () => {
    const structuredWorkout = {
      zoneProfileSnapshot: {
        power: {
          ranges: [
            { min: 0, max: 150 },
            { min: 151, max: 220 }
          ]
        },
        heartRate: { ranges: [] },
        pace: { ranges: [], thresholdMps: 4 }
      },
      steps: [
        { durationSeconds: 600, power: { value: 200, units: 'w' } },
        { durationSeconds: 300, heartRate: { value: 0.8, units: 'LTHR' } },
        { durationSeconds: 60, pace: { range: { start: 4, end: 4 }, units: 'm/s' } }
      ]
    }
    expect(minutes({ type: 'Run', structuredWorkout })).toEqual({ Z2: 15, Z4: 1 })
  })

  const spent = (workout: ZoneDistributionWorkout, athlete = {}) =>
    Object.fromEntries(
      useZoneDistribution([workout], athlete)
        .filter((zone) => zone.duration > 0)
        .map((zone) => [zone.name, zone.duration])
    )

  it('compares watts with the present FTP of the sport', () => {
    const steps = [{ durationSeconds: 1200, power: { value: 250, units: 'w' } }]
    const ride = { type: 'Ride', structuredWorkout: { steps } }
    expect(spent(ride, { userFtp: 250 })).toEqual({ Z4: 1200 })
    const sportSettings = [{ isDefault: true, types: [], ftp: 400 }]
    expect(spent(ride, { sportSettings, userFtp: 250 })).toEqual({ Z2: 1200 })
  })

  it('gives the steps of a repeat the target of their set', () => {
    const set = {
      reps: 3,
      power: { value: 100, units: '%' },
      steps: [
        { type: 'Active', durationSeconds: 300 },
        { type: 'Rest', durationSeconds: 60 }
      ]
    }
    expect(spent({ type: 'Ride', structuredWorkout: { steps: [set] } })).toEqual({
      Z1: 180,
      Z4: 900
    })
  })

  it('adds a seventh zone only for athletes who have time in it', () => {
    const sprint = { durationSeconds: 30, power: { value: 7, units: 'power_zone' } }
    const ride = { type: 'Ride', structuredWorkout: { steps: [sprint] } }
    expect(spent(ride)).toEqual({ Z7: 30 })
    expect(useZoneDistribution([]).map((zone) => zone.name)).not.toContain('Z7')
  })
})

it('counts strength sessions by their display names in the planned week', () => {
  const workouts = ['Strength Training', 'Resistance Training'].map((type) => ({
    type,
    durationSec: 1800
  }))
  const zones = useZoneDistribution(workouts)
  expect(zones.find((zone) => zone.name === 'Strength')?.duration).toBe(3600)
})

describe('planned heart rate zones', () => {
  const hrZones = [120, 140, 150, 170, 200].map((max, i, all) => ({
    min: i ? all[i - 1]! + 1 : 60,
    max
  }))
  const athlete = { sportSettings: [{ isDefault: true, types: [], maxHr: 200, hrZones }] }
  const run = (steps: any[]) => [{ type: 'Run', structuredWorkout: { steps } }]
  const times = (...args: Parameters<typeof useZoneDistribution>) =>
    useZoneDistribution(...args)
      .filter((zone) => zone.duration > 0)
      .map((zone) => [zone.name, zone.duration])

  it('places a share of the maximum at its bpm without a threshold heart rate', () => {
    const workouts = run([{ durationSeconds: 1200, heartRate: { value: 0.8, units: 'HR' } }])
    expect(times(workouts, athlete)).toEqual([['Z4', 1200]])
    expect(times(workouts, athlete, 'heartRate', hrZones)).toEqual([['Z4', 1200]])
  })

  it('counts only heart rate targets in heart rate rows', () => {
    const workouts = run([
      { durationSeconds: 600, pace: { value: 2, units: 'Zone' } },
      { durationSeconds: 300 },
      { durationSeconds: 120, heartRate: { value: 130, units: 'bpm' } }
    ])
    expect(times(workouts, athlete, 'heartRate', hrZones)).toEqual([['Z2', 120]])
    expect(times(workouts, athlete).reduce((sum, [, s]) => sum + Number(s), 0)).toBe(1020)
  })
})

import { describe, expect, it } from 'vitest'
import {
  calculateDailyCalorieBreakdown,
  estimateWorkoutCalories,
  getEnergyModel,
  FUELING_SPORT_SETTINGS_SELECT,
  fuelingFtpFor
} from '../../../../../server/utils/nutrition-domain/energy'
import type { FuelingProfile } from '../../../../../server/utils/nutrition-domain/types'

const profile: FuelingProfile = {
  weight: 80,
  ftp: 250,
  currentCarbMax: 90,
  bmr: 1600,
  activityLevel: 'ACTIVE',
  baseCaloriesMode: 'AUTO',
  targetAdjustmentPercent: 0
}

describe('getEnergyModel', () => {
  it('routes each sport to the right cost model', () => {
    expect(getEnergyModel('Ride')).toBe('CYCLING')
    expect(getEnergyModel('VirtualRide')).toBe('CYCLING')
    expect(getEnergyModel('Run')).toBe('RUN')
    expect(getEnergyModel('TrailRun')).toBe('RUN')
    expect(getEnergyModel('Swim')).toBe('SWIM')
    expect(getEnergyModel('WeightTraining')).toBe('RESISTANCE')
    expect(getEnergyModel('Weight Training')).toBe('RESISTANCE')
    expect(getEnergyModel('Yoga')).toBe('LOW_INTENSITY')
    expect(getEnergyModel('Kitesurfing')).toBe('DEFAULT')
  })
})

describe('estimateWorkoutCalories', () => {
  it('costs cycling from power', () => {
    // 250W FTP at 0.8 IF for an hour = 200W = 720 kJ.
    const kcal = estimateWorkoutCalories(profile, {
      type: 'Ride',
      intensity: 0.8,
      durationHours: 1
    })
    expect(kcal).toBe(720)
  })

  it('does not use FTP to cost a run', () => {
    const run = estimateWorkoutCalories(profile, {
      type: 'Run',
      intensity: 0.8,
      durationHours: 1
    })
    const ride = estimateWorkoutCalories(profile, {
      type: 'Ride',
      intensity: 0.8,
      durationHours: 1
    })

    expect(run).not.toBe(ride)
    // An hour of running for an 80kg athlete lands in a physiologically sane band.
    expect(run).toBeGreaterThan(700)
    expect(run).toBeLessThan(1300)
  })

  it('costs a gym session far below an equivalent hour of endurance work', () => {
    const gym = estimateWorkoutCalories(profile, {
      type: 'WeightTraining',
      intensity: 0.8,
      durationHours: 1
    })

    expect(gym).toBeGreaterThan(300)
    expect(gym).toBeLessThan(700)
  })

  it('scales with bodyweight for MET-based sports but not for cycling', () => {
    const heavy = { ...profile, weight: 100 }

    expect(
      estimateWorkoutCalories(heavy, { type: 'Run', intensity: 0.7, durationHours: 1 })
    ).toBeGreaterThan(
      estimateWorkoutCalories(profile, { type: 'Run', intensity: 0.7, durationHours: 1 })
    )
    expect(estimateWorkoutCalories(heavy, { type: 'Ride', intensity: 0.7, durationHours: 1 })).toBe(
      estimateWorkoutCalories(profile, { type: 'Ride', intensity: 0.7, durationHours: 1 })
    )
  })

  it('returns nothing for a zero-length session', () => {
    expect(
      estimateWorkoutCalories(profile, { type: 'Ride', intensity: 0.8, durationHours: 0 })
    ).toBe(0)
  })
})

describe('calculateDailyCalorieBreakdown', () => {
  it('prefers measured calories over the estimate', () => {
    const breakdown = calculateDailyCalorieBreakdown(profile, [
      {
        title: 'Ride',
        type: 'Ride',
        durationHours: 1,
        intensity: 0.8,
        calories: 950,
        source: 'completed'
      }
    ])

    expect(breakdown.activityCalories).toBe(950)
    expect(breakdown.workouts[0]?.sourceType).toBe('actual')
  })

  it('ignores calories attached to a merely planned workout', () => {
    const breakdown = calculateDailyCalorieBreakdown(profile, [
      {
        title: 'Ride',
        type: 'Ride',
        durationHours: 1,
        intensity: 0.8,
        calories: 950,
        source: 'planned'
      }
    ])

    expect(breakdown.activityCalories).toBe(720)
    expect(breakdown.workouts[0]?.sourceType).toBe('estimated')
  })

  it('no longer inflates a strength day through the cycling power model', () => {
    const breakdown = calculateDailyCalorieBreakdown(profile, [
      { title: 'Strength', type: 'WeightTraining', durationHours: 1, intensity: 0.8 }
    ])

    // The old model charged FTP x IF x 3.6 = 720 kcal for an hour in the gym.
    expect(breakdown.activityCalories).toBeLessThan(720)
  })
})

describe('estimateWorkoutCalories without an FTP', () => {
  it('costs a ride from bodyweight instead of an assumed FTP', () => {
    const ride = { type: 'Ride', intensity: 0.7, durationHours: 1 }

    expect(estimateWorkoutCalories({ ftp: 0, weight: 60 }, ride)).toBe(552)
    expect(estimateWorkoutCalories({ ftp: 0, weight: 90 }, ride)).toBe(828)
  })
})

describe('indoor FTP (CW-1501)', () => {
  const indoor: FuelingProfile = {
    ...profile,
    sportSettings: [{ types: ['Ride', 'VirtualRide'], ftp: 250, indoorFtp: 200 }]
  }

  it('costs a ride on a trainer from the indoor FTP, and one outside from the general one', () => {
    const cost = (type: string) =>
      estimateWorkoutCalories(indoor, { type, intensity: 0.8, durationHours: 1 })
    expect(cost('VirtualRide')).toBe(576)
    expect(cost('Ride')).toBe(720)
  })
})

it('uses the resistance model for resistance training', () => {
  const session = { type: 'Resistance Training', durationHours: 1, intensity: 0.6 }
  expect(estimateWorkoutCalories({ weight: 70, ftp: 220 }, session)).toBe(378)
})

it('uses the first qualifying indoor FTP in fueling query order', () => {
  const rows = [
    { id: 'a', createdAt: new Date(1), types: ['VirtualRide'], ftp: 250, indoorFtp: 240 },
    { id: 'b', createdAt: new Date(0), types: ['VirtualRide'], ftp: 250, indoorFtp: 225 },
    { id: 'c', createdAt: new Date(0), types: ['VirtualRide'], ftp: 250, indoorFtp: 230 }
  ]
  const selected = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).filter(([field]) => field in FUELING_SPORT_SETTINGS_SELECT)
    )
  )
  expect(selected).toEqual(rows)
  expect(fuelingFtpFor('VirtualRide', 260, selected)).toBe(240)
  expect(fuelingFtpFor('VirtualRide', 260, selected.reverse())).toBe(230)
  expect(fuelingFtpFor('VirtualRide', 260, selected.slice(1))).toBe(225)
})

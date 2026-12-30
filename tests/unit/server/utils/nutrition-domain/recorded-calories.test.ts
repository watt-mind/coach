import { describe, expect, it } from 'vitest'
import {
  calculateDailyCalorieBreakdown,
  toWorkoutEvents
} from '../../../../../server/utils/nutrition-domain'

const ride = (fields: object = {}) => ({
  type: 'Ride',
  title: 'Ride',
  source: 'garmin',
  date: new Date('2026-07-19T08:00:00Z'),
  durationSec: 3600,
  durationHours: 1,
  intensity: 0.675,
  ...fields
})
const simulated = (fields?: object) => {
  const [event] = toWorkoutEvents([ride(fields)], {}, 'UTC')
  return { kcal: event!.drainKcalPerInterval * 4, carbs: event!.drainGramsPerInterval * 4 }
}
const planned = (fields?: object) =>
  calculateDailyCalorieBreakdown({ weight: 70, ftp: 250, bmr: 1600 } as any, [ride(fields)])
    .workouts[0]!

describe('recorded calories (CW-1602)', () => {
  it('count alike in the fueling plan and the energy balance', () => {
    expect(planned({ calories: 800 })).toMatchObject({ calories: 800, sourceType: 'actual' })
    expect(simulated({ calories: 800 }).kcal).toBeCloseTo(800)
    // The tank still follows the intensity
    expect(simulated({ calories: 800 }).carbs).toBe(simulated().carbs)
  })

  it.each([0, 5000])('are estimated in both when the recording says %s', (calories) => {
    expect(planned({ calories })).toMatchObject({ sourceType: 'estimated' })
    expect(simulated({ calories })).toEqual(simulated())
  })
})

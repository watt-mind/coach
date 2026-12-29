import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { calculateBestPowers } from './best-power'
import { createBestsReader } from './workout-bests'

export const POWER_CURVE_DURATIONS = [5, 10, 30, 60, 120, 300, 600, 1200, 1800, 3600]

/**
 * Best average power of each workout for POWER_CURVE_DURATIONS; workouts without power are left
 * out.
 */
export const getBestPowersByWorkout = createBestsReader({
  // Raise the number when calculateBestPowers gives other values for the same stream
  cacheName: `power-bests:v4:${POWER_CURVE_DURATIONS.join('-')}`,
  series: 'watts',
  read: (ids) => workoutStreamRepository.findWattsByWorkoutIds(ids, { numericJson: true }),
  measure: ({ watts, time }) => calculateBestPowers(watts, time, POWER_CURVE_DURATIONS)
})

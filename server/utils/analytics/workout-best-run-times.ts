import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { cleanTrack, fastestTimeOver } from '../running-track'
import { createBestsReader } from './workout-bests'

/** In meters. Those of running records are the same as there, so that both show one time. */
export const PACE_CURVE_DISTANCES = [400, 1000, 1609, 3000, 5000, 10000, 21097, 42195]

/** The fastest time over each distance in seconds; 0 when the run is shorter. */
export function fastestRunTimes(
  time: number[] | null | undefined,
  distance: number[] | null | undefined
): number[] {
  if (!Array.isArray(time) || !Array.isArray(distance)) return PACE_CURVE_DISTANCES.map(() => 0)
  const [at, meters] = cleanTrack(time, distance)
  if (at.length === 0) return PACE_CURVE_DISTANCES.map(() => 0)
  return PACE_CURVE_DISTANCES.map((target) => Math.round(fastestTimeOver(at, meters, target) ?? 0))
}

/**
 * The fastest times of each workout for PACE_CURVE_DISTANCES; workouts without a distance series
 * are left out.
 */
export const getBestRunTimesByWorkout = createBestsReader({
  // Raise the number when fastestRunTimes gives other values for the same stream
  cacheName: `run-bests:v1:${PACE_CURVE_DISTANCES.join('-')}`,
  series: 'distance',
  read: (ids) => workoutStreamRepository.findDistancesByWorkoutIds(ids),
  measure: ({ time, distance }) => fastestRunTimes(time, distance)
})

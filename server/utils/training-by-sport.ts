import { getStressScore, type WorkoutLoad } from '../../shared/training-load'

/** One line per sport with its sessions, hours and load, the most trained first. */
export function describeBySport(
  workouts: Array<WorkoutLoad & { type?: string | null; durationSec: number }>
): string {
  const sports = new Map<string, { count: number; seconds: number; load: number }>()
  for (const workout of workouts) {
    const type = workout.type || 'Other'
    const sum = sports.get(type) ?? { count: 0, seconds: 0, load: 0 }
    sports.set(type, {
      count: sum.count + 1,
      seconds: sum.seconds + workout.durationSec,
      load: sum.load + getStressScore(workout)
    })
  }
  return [...sports]
    .sort(([, a], [, b]) => b.seconds - a.seconds)
    .map(
      ([type, { count, seconds, load }]) =>
        `  - ${type}: ${count} workouts, ${(seconds / 3600).toFixed(1)} h, ${Math.round(load)} TSS`
    )
    .join('\n')
}

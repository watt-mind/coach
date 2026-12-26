import {
  describeTss,
  getStressScore,
  getTssLoad,
  summarizeTss,
  type WorkoutLoad
} from '../../shared/training-load'

/** One line per sport with its sessions, hours and load, the most trained first. */
export function describeBySport(
  workouts: Array<WorkoutLoad & { type?: string | null; durationSec: number }>
): string {
  const sports = new Map<string, typeof workouts>()
  for (const workout of workouts) {
    const type = workout.type || 'Other'
    sports.set(type, [...(sports.get(type) ?? []), workout])
  }
  return [...sports]
    .map(([type, list]) => ({
      type,
      list,
      seconds: list.reduce((sum, workout) => sum + workout.durationSec, 0),
      // What is not in the TSS is a load from TRIMP alone.
      trimp: list.reduce((sum, workout) => sum + getStressScore(workout) - getTssLoad(workout), 0)
    }))
    .sort((a, b) => b.seconds - a.seconds)
    .map(
      ({ type, list, seconds, trimp }) =>
        `  - ${type}: ${list.length} workouts, ${(seconds / 3600).toFixed(1)} h, ${describeTss(summarizeTss(list), ' TSS')}` +
        (trimp > 0 ? `, ${Math.round(trimp)} TRIMP` : '')
    )
    .join('\n')
}

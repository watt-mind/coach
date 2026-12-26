import { getStressScore, getTssLoad, type WorkoutLoad } from '../../shared/training-load'

/** One line per sport with its sessions, hours and load, the most trained first. */
export function describeBySport(
  workouts: Array<WorkoutLoad & { type?: string | null; durationSec: number }>
): string {
  const sports = new Map<string, { count: number; seconds: number; tss: number; trimp: number }>()
  for (const workout of workouts) {
    const type = workout.type || 'Other'
    const sum = sports.get(type) ?? { count: 0, seconds: 0, tss: 0, trimp: 0 }
    sports.set(type, {
      count: sum.count + 1,
      seconds: sum.seconds + workout.durationSec,
      tss: sum.tss + getTssLoad(workout),
      // What is not in the TSS is a load from TRIMP alone.
      trimp: sum.trimp + getStressScore(workout) - getTssLoad(workout)
    })
  }
  return [...sports]
    .sort(([, a], [, b]) => b.seconds - a.seconds)
    .map(
      ([type, { count, seconds, tss, trimp }]) =>
        `  - ${type}: ${count} workouts, ${(seconds / 3600).toFixed(1)} h, ${Math.round(tss)} TSS` +
        (trimp > 0 ? `, ${Math.round(trimp)} TRIMP` : '')
    )
    .join('\n')
}

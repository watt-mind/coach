import { getEffectiveTss, getStressScoreUnit, type WorkoutLoad } from '../../shared/training-load'

/** The average load of the workouts for each unit, a measured 0 included. */
export function similarityLoadReference(workouts: WorkoutLoad[]) {
  const average = (unit: 'TSS' | 'TRIMP') => {
    const loads = workouts
      .filter((workout) => getStressScoreUnit(workout) === unit)
      .flatMap((workout) => getEffectiveTss(workout) ?? [])
    return loads.length ? loads.reduce((sum, load) => sum + load, 0) / loads.length : null
  }
  return { TSS: average('TSS'), TRIMP: average('TRIMP') }
}

/** How close the load is to the average of its unit, from 0 to 1. Null when they can't be compared. */
export function loadSimilarity(
  workout: WorkoutLoad,
  reference: ReturnType<typeof similarityLoadReference>
): number | null {
  const load = getEffectiveTss(workout)
  const target = reference[getStressScoreUnit(workout)]
  if (load === null || target === null) return null
  if (target === 0) return load === 0 ? 1 : 0
  return Math.max(0, 1 - Math.abs(load - target) / target)
}

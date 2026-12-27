import { normalizeWorkoutSport } from '#shared/workout-support-matrix'

/**
 * How the structure of a planned workout is shown and edited. A list of exercises has no steps, so
 * it is shown as strength whatever the type says. Other types get the view for rides.
 */
export function plannedWorkoutView(
  type: string | null | undefined,
  structure: any
): 'strength' | 'run' | 'swim' | 'ride' {
  const sport = normalizeWorkoutSport(type)
  const hasExercises = Boolean(structure?.blocks?.length || structure?.exercises?.length)
  if (sport === 'strength' || (hasExercises && !structure?.steps?.length)) return 'strength'
  return sport === 'run' || sport === 'swim' ? sport : 'ride'
}

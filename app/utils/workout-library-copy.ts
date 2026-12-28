import { createRepeatable } from './repeatable-create'

type LibraryCopy = { title: string } & ({ workoutId: string } | { plannedWorkoutId: string })

export function createWorkoutLibrarySaver() {
  const save = createRepeatable()
  return (copy: LibraryCopy) =>
    save(JSON.stringify(copy), (creationId) =>
      $fetch<any, string>('/api/library/workouts/save', {
        method: 'POST',
        timeout: 60_000,
        body: { ...copy, creationId }
      })
    )
}

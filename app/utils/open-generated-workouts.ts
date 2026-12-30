/**
 * The generated sessions of these weeks that go when the weeks do, see
 * `removeGeneratedPlannedWorkouts` on the server. Races stay too, which only the server knows.
 */
export function openGeneratedWorkouts(weeks: any[] | undefined, today: Date): any[] {
  const firstDay = today.toISOString().slice(0, 10)
  return (weeks || []).flatMap((week) =>
    (week.workouts || []).filter(
      (workout: any) =>
        workout.managedBy !== 'USER' &&
        !workout.completed &&
        workout.completionStatus !== 'COMPLETED' &&
        !workout.completedWorkouts?.length &&
        String(workout.date).slice(0, 10) >= firstDay
    )
  )
}

/** Time and load of the sessions that are still planned, rounded only after adding them up. */
export function scheduledTotals(workouts: any[]) {
  const planned = workouts.filter(
    (workout) => workout.type !== 'Rest' && workout.completionStatus !== 'SKIPPED'
  )
  const sum = (key: string) => planned.reduce((total, workout) => total + (workout[key] || 0), 0)
  return { minutes: Math.round(sum('durationSec') / 60), tss: Math.round(sum('tss')) }
}

/** A coach's note in the calendar is stored as a planned workout, but it is not a session. */
export function isPlannedNote(workout: { type?: string | null; category?: string | null }) {
  return workout.type === 'Note' || workout.category === 'Note'
}

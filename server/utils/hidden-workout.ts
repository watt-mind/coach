/**
 * Rows of the sync queue that only remember imported workouts the athlete deleted here. Their events
 * stay on Intervals.icu, nothing is sent, and imports leave them out. Nothing has to clear a row: an
 * event ID is never used again, and a workout that is on the calendar again is imported as usual.
 */
export const HIDDEN_WORKOUT = {
  entityType: 'planned_workout',
  operation: 'HIDE',
  status: 'COMPLETED'
}

export const hiddenWorkout = (
  userId: string,
  { id, externalId }: { id: string; externalId: string }
) => ({
  ...HIDDEN_WORKOUT,
  userId,
  entityId: id,
  payload: { externalId },
  attempts: 0,
  completedAt: new Date()
})

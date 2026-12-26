/**
 * The key, in the `planned-workout` namespace, of the text for a saved change that Intervals.icu
 * does not have yet. Null when nothing is waiting.
 */
export function pendingSyncTextKey(
  response: { syncStatus?: string; workout?: { syncConflict?: boolean | null } } | null | undefined
) {
  if (response?.syncStatus !== 'pending') return null
  return response.workout?.syncConflict
    ? 'toast_schedule_conflict_desc'
    : 'toast_schedule_pending_desc'
}

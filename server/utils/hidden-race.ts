/**
 * Rows of the sync queue that only remember past races the athlete deleted here. They stay on
 * Intervals.icu, nothing is sent, and imports leave them out.
 */
export const HIDDEN_RACE = {
  entityType: 'racing_event',
  operation: 'HIDE',
  status: 'COMPLETED'
}

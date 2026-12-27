/**
 * Whether midnight UTC on a completed workout can stand for "no time": hand-made entries were once
 * stored with only their day. Their IDs end in the milliseconds of the entry. Those made since then
 * have a UUID and always a time, as has everything that comes from a device or another service.
 */
export function mayLackStartTime(workout: { externalId?: string | null }): boolean {
  return /^manual-\d{13}$/.test(workout.externalId || '')
}

/**
 * The stored altitude with null where nothing was measured. The column takes no nulls, so a missing
 * sample is stored as exactly 0, while a recorded 0 keeps an offset (see WHOLE_NUMBER_OFFSET).
 */
export function measuredAltitude(altitude: unknown): (number | null)[] {
  if (!Array.isArray(altitude)) return []
  return altitude.map((value) => (typeof value === 'number' && value !== 0 ? value : null))
}

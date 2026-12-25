/**
 * For an update of a stored workout: without the totals that the file's session doesn't state, so
 * that the zeros of normalizeFitSession don't replace what a provider summary reported. A session
 * rebuilt from records states neither.
 */
export function omitUnstatedSessionTotals<T extends object>(update: T, session: any): T {
  const result = { ...update } as Record<string, unknown>
  if (session.reconstructed || session.total_calories == null) delete result.calories
  if (session.reconstructed || session.total_ascent == null) delete result.elevationGain
  return result as T
}

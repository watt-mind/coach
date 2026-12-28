/**
 * For an update of a stored workout: without the values that we only worked out from the records
 * where the workout has one already, such as from the summary of the provider. There a zero means that
 * nothing was measured.
 */
export function keepStatedValues<T extends object>(
  update: T,
  stated: object,
  stored: object | null
): T {
  const statedValues = stated as Record<string, unknown>
  const storedValues = stored as Record<string, unknown> | null
  return Object.fromEntries(
    Object.entries(update).filter(
      ([field, value]) => !value || Boolean(statedValues[field]) || !storedValues?.[field]
    )
  ) as T
}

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

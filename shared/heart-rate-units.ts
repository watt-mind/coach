/** Whether a heart rate is written as a share of the maximum: "HR", "%hr", "maxHr", "%hrmax". */
export function isMaxHeartRateUnit(units: unknown): boolean {
  return /^%?\s*hr$|max/i.test(String(units ?? '').trim())
}

/**
 * The target in bpm if its number can't be the share its unit says. Warm-ups, rests and cool-downs
 * were once limited in bpm but kept the unit of the share: 118 "HR" is 118 bpm, not 118 %.
 */
export function withPlausibleHeartRateUnit<T>(target: T, stepType?: unknown): T {
  if (!target || typeof target !== 'object') return target
  const { units, value, range } = target as {
    units?: unknown
    value?: unknown
    range?: { start?: unknown; end?: unknown } | null
  }
  const isMax = isMaxHeartRateUnit(units)
  if (!isMax && !/^%?\s*lthr$/i.test(String(units ?? '').trim())) return target

  const isEasy = /warm|cool|rest|recover/i.test(String(stepType ?? ''))
  const highestShare = isMax ? 100 : isEasy ? 105 : 130
  const highest = Math.max(
    ...[value, range?.start, range?.end].map(Number).filter((number) => Number.isFinite(number))
  )
  return highest > highestShare ? { ...target, units: 'bpm' } : target
}

/** A share as one of the threshold heart rate, or unchanged when a heart rate is unknown. */
export function heartRateShareOfThreshold(
  share: number,
  units: unknown,
  refs: { lthr?: number | null; maxHr?: number | null }
): number {
  const lthr = Number(refs.lthr || 0)
  const maxHr = Number(refs.maxHr || 0)
  return isMaxHeartRateUnit(units) && lthr > 0 && maxHr > 0 ? (share * maxHr) / lthr : share
}

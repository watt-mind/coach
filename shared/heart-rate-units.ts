/** Whether a heart rate is written as a share of the maximum: "HR", "%hr", "maxHr", "%hrmax". */
export function isMaxHeartRateUnit(units: unknown): boolean {
  return /^%?\s*hr$|max/i.test(String(units ?? '').trim())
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

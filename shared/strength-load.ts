/** Strength work has no measured effort, so an hour of a session counts as a fixed load. */
const STRENGTH_TSS_PER_HOUR = 40

/** The load of a strength session of this length. */
export function strengthSessionTss(durationSec: number | null | undefined) {
  const hours = Number(durationSec || 0) / 3600
  return hours > 0 ? Math.round(hours * STRENGTH_TSS_PER_HOUR) : 0
}

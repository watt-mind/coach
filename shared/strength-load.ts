/** Strength work has no measured effort, so an hour of a session counts as a fixed load. */
const STRENGTH_TSS_PER_HOUR = 40

/** The load of a strength session of this length. */
export function strengthSessionTss(durationSec: number | null | undefined) {
  const hours = Number(durationSec || 0) / 3600
  return hours > 0 ? Math.round(hours * STRENGTH_TSS_PER_HOUR) : 0
}

export function importedStrengthLoad(
  durationSec: number,
  stored?: {
    durationSec: number
    manuallyEditedFields: string[]
    tss: number | null
    tssEstimate: number | null
    trainingLoad: number | null
    hrLoad: number | null
    trimp: number | null
  } | null
) {
  if (
    stored &&
    (stored.trainingLoad ||
      stored.hrLoad ||
      stored.trimp ||
      stored.manuallyEditedFields?.includes('tss') ||
      (stored.tss != null && stored.tss !== stored.tssEstimate))
  )
    return {}
  const duration = stored?.manuallyEditedFields?.includes('durationSec')
    ? stored.durationSec
    : durationSec
  const estimate = strengthSessionTss(duration)
  return estimate ? { tss: estimate, tssEstimate: estimate } : {}
}

/** Whether a structure is one of the strength editor, also when it has no exercises yet. */
export function isStrengthRoutine(structuredWorkout: any): boolean {
  if (structuredWorkout?.steps?.length) return false
  return Array.isArray(structuredWorkout?.exercises) || Array.isArray(structuredWorkout?.blocks)
}

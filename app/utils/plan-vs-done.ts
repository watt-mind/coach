import { getStressScore, getStressScoreUnit, type WorkoutLoad } from '#shared/training-load'

/** How a completed workout compares with its plan, in one word. */
export type PlanResult = 'as_planned' | 'shorter' | 'longer' | 'easier' | 'harder'

/** Within this share of the plan, a duration counts as what was planned. */
const DURATION_TOLERANCE = 0.1
/** Load varies more than time for the same session, so it gets more room. */
const LOAD_TOLERANCE = 0.15

interface DoneAmounts extends WorkoutLoad {
  durationSec?: number | null
  /** Another recording belongs to the same plan, which none of them can be measured by alone. */
  sharesPlan?: boolean
}

interface PlannedAmounts {
  durationSec?: number | null
  tss?: number | null
}

/**
 * The result from the recorded numbers alone, for every workout with a plan, also before the coach
 * has analyzed it. Duration comes first, because a different length explains a different load.
 */
export function planResult(
  planned: PlannedAmounts | null | undefined,
  done: DoneAmounts | null | undefined
): PlanResult | null {
  if (!planned || !done || done.sharesPlan) return null

  const hasDuration = Boolean(planned.durationSec && done.durationSec)
  if (hasDuration) {
    const share = done.durationSec! / planned.durationSec!
    if (share < 1 - DURATION_TOLERANCE) return 'shorter'
    if (share > 1 + DURATION_TOLERANCE) return 'longer'
  }

  const load = plannedLoadShare(planned, done)
  if (load !== null) {
    if (load < 1 - LOAD_TOLERANCE) return 'easier'
    if (load > 1 + LOAD_TOLERANCE) return 'harder'
  }
  return hasDuration || load !== null ? 'as_planned' : null
}

/** Done load as a share of the planned one. TRIMP and TSS are different scales, so no share. */
function plannedLoadShare(planned: PlannedAmounts, done: WorkoutLoad): number | null {
  const load = getStressScore(done)
  if (!planned.tss || load <= 0 || getStressScoreUnit(done) !== 'TSS') return null
  return load / planned.tss
}

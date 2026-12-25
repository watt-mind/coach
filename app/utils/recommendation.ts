/** Advice to train on a day that had no open planned workout when it was generated. */
export function isUnplannedSessionAdvice(
  recommendation:
    | {
        status?: string | null
        recommendation?: string | null
        analysisJson?: { guardrails?: { plannedWorkoutCandidateCount?: number } } | null
      }
    | null
    | undefined
): boolean {
  return (
    recommendation?.status === 'COMPLETED' &&
    !!recommendation.recommendation &&
    recommendation.recommendation !== 'rest' &&
    recommendation.analysisJson?.guardrails?.plannedWorkoutCandidateCount === 0
  )
}

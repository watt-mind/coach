/** Earlier runs replaced the summary of a stored comparison with one of these when they failed. */
const FAILURE_SUMMARY = /^(Analysis failed: |Workout analysis quota exceeded\.$)/

/**
 * What a stored comparison with the plan can show: the last successful result, if it is still
 * whole, and whether the latest attempt failed.
 */
export function readPlanAdherence<
  T extends { analysisStatus?: string | null; summary?: string | null }
>(record: T | null | undefined): { result: T | null; hasFailed: boolean } {
  if (!record) return { result: null, hasFailed: false }
  return {
    result: FAILURE_SUMMARY.test(record.summary ?? '') ? null : record,
    hasFailed: ['FAILED', 'QUOTA_EXCEEDED'].includes(record.analysisStatus ?? '')
  }
}

/**
 * How long a PROCESSING analysis blocks a new request. A running attempt takes up to 5 minutes and
 * the wait before the next one up to 5 more, and each attempt touches the row when it starts. A
 * row that has been quiet for longer belongs to a run that died.
 */
export const STALE_PROCESSING_MS = 15 * 60 * 1000

/** Whether a stored PROCESSING status still belongs to a live run. */
export function isAnalysisProcessing(
  status: string | null | undefined,
  updatedAt?: string | Date | null,
  now = Date.now()
): boolean {
  if (status !== 'PROCESSING') return false
  return !(updatedAt && now - new Date(updatedAt).getTime() >= STALE_PROCESSING_MS)
}

/** A queued analysis only blocks a new request for a while, as its job may have been lost. */
const STALE_PENDING_MS = 5 * 60 * 1000

/** Whether a stored analysis is queued or running, so that a new request would duplicate it. */
export function isAnalysisInProgress(
  status: string | null | undefined,
  updatedAt?: string | Date | null,
  now = Date.now()
): boolean {
  if (status !== 'PENDING') return isAnalysisProcessing(status, updatedAt, now)
  return !(updatedAt && now - new Date(updatedAt).getTime() >= STALE_PENDING_MS)
}

/**
 * The status of a row whose requested analysis will not run. An earlier result stays on the row.
 * `previous` is the status from before the request; a cancellation no longer knows it.
 */
export function getStatusWithoutRun(
  previous: string | null | undefined,
  hasResult: boolean
): string | null {
  const isLost =
    previous === undefined ||
    previous === 'PENDING' ||
    previous === 'PROCESSING' ||
    (previous === 'COMPLETED' && !hasResult)
  if (!isLost) return previous
  return hasResult ? 'COMPLETED' : 'FAILED'
}

/** What a run writes to a workout together with its analysis, and an invalidation takes away. */
const SCORES = {
  overall: 'overallScore',
  technical: 'technicalScore',
  effort: 'effortScore',
  pacing: 'pacingScore',
  execution: 'executionScore'
} as const

/**
 * Whether new data invalidated the stored analysis of a workout and no analysis succeeded since.
 * The status alone can't tell: a new attempt that fails turns OUTDATED into FAILED. But only an
 * invalidation takes the scores of an analysis off the workout and leaves the analysis itself.
 */
export function isAnalysisOutdated(
  workout: { aiAnalysisStatus?: string | null; aiAnalysisJson?: unknown } & {
    [Field in (typeof SCORES)[keyof typeof SCORES]]?: number | null
  }
): boolean {
  if (workout.aiAnalysisStatus === 'OUTDATED') return true
  if (workout.aiAnalysisStatus === 'COMPLETED') return false
  const scores = (workout.aiAnalysisJson as { scores?: Record<string, unknown> } | null)?.scores
  if (!scores) return false
  const keys = Object.keys(SCORES) as Array<keyof typeof SCORES>
  return (
    keys.some((key) => typeof scores[key] === 'number') &&
    keys.every((key) => workout[SCORES[key]] == null)
  )
}

/** What a query has to select for `isAnalysisOutdated`, next to `aiAnalysisJson`. */
export const ANALYSIS_STATE_SELECT = {
  aiAnalysisStatus: true,
  overallScore: true,
  technicalScore: true,
  effortScore: true,
  pacingScore: true,
  executionScore: true
} as const

/** Takes the scores of an analysis off its workout, as an invalidation does. */
export const WITHOUT_ANALYSIS_SCORES = {
  overallScore: null,
  technicalScore: null,
  effortScore: null,
  pacingScore: null,
  executionScore: null,
  overallQualityExplanation: null,
  technicalExecutionExplanation: null,
  effortManagementExplanation: null,
  pacingStrategyExplanation: null,
  executionConsistencyExplanation: null
}

/** A note as the analysis reads it: spacing changes nothing about it. */
export const noteText = (notes?: string | null) => (notes ?? '').replace(/\s+/g, ' ').trim()

/**
 * Whether new notes replace a note that the stored analysis of the workout has read. A note that was
 * written after the analysis changes nothing about it. A run that is still working compares the note
 * it read by itself when it saves its result.
 */
export function replacesAnalyzedNote(
  workout: {
    notes?: string | null
    notesUpdatedAt?: string | Date | null
    aiAnalyzedAt?: string | Date | null
  },
  notes: string | null
): boolean {
  if (!noteText(workout.notes) || noteText(workout.notes) === noteText(notes)) return false
  if (!workout.aiAnalyzedAt) return false
  return !(
    workout.notesUpdatedAt && new Date(workout.notesUpdatedAt) > new Date(workout.aiAnalyzedAt)
  )
}

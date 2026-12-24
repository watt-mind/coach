/**
 * How long a PROCESSING analysis blocks a new request. A running attempt takes up to 5 minutes and
 * the wait before the next one up to 5 more, and each attempt touches the row when it starts. A
 * row that has been quiet for longer belongs to a run that died.
 */
export const STALE_PROCESSING_MS = 15 * 60 * 1000

/** Whether a stored PROCESSING status still belongs to a live run. */
export function isAnalysisProcessing(
  status: string | null | undefined,
  updatedAt?: string | Date | null
): boolean {
  if (status !== 'PROCESSING') return false
  return !(updatedAt && Date.now() - new Date(updatedAt).getTime() >= STALE_PROCESSING_MS)
}

/** A queued analysis only blocks a new request for a while, as its job may have been lost. */
const STALE_PENDING_MS = 5 * 60 * 1000

/** Whether a stored analysis is queued or running, so that a new request would duplicate it. */
export function isAnalysisInProgress(
  status: string | null | undefined,
  updatedAt?: string | Date | null
): boolean {
  if (status !== 'PENDING') return isAnalysisProcessing(status, updatedAt)
  return !(updatedAt && Date.now() - new Date(updatedAt).getTime() >= STALE_PENDING_MS)
}

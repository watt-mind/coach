/**
 * What to say under an upload's counts: whether anything is still to be processed, or every
 * accepted file was in the history already. Nothing when every file failed.
 */
export function uploadOutcome(counts: { processed: number; duplicates: number; queued: boolean }) {
  if (counts.processed > 0 || counts.queued) return 'processing'
  return counts.duplicates > 0 ? 'nothing_new' : null
}

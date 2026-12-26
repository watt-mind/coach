export const GENERATION_FAILURE_STATUSES = [
  'FAILED',
  'TIMED_OUT',
  'CANCELED',
  'CRASHED',
  'SYSTEM_FAILURE'
]

export function generationOutcome(output?: { skipped?: boolean; success?: boolean }) {
  if (output?.skipped) return 'skipped'
  return output?.success === false ? 'failed' : 'success'
}

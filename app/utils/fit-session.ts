/** What the session of a FIT file states. Older imports kept it under another name. */
export function readFitSession(extrasMeta: Record<string, any> | null | undefined) {
  return extrasMeta?.sessionSummary || extrasMeta?.fitSession || null
}

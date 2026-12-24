import type { GeminiErrorType } from './gemini'

/**
 * Sentry tags for a failed Gemini call, so that one upstream incident can be filtered and alerted
 * on across tasks. `generateStructuredAnalysis` and `generateCoachAnalysis` set the class on the
 * error. Kept apart from `gemini.ts` so that error reporting does not load the AI client.
 */
export function getGeminiErrorTags(
  error: unknown
): { gemini_error_type: GeminiErrorType } | undefined {
  const type = (error as { geminiErrorType?: GeminiErrorType } | null | undefined)?.geminiErrorType
  return type ? { gemini_error_type: type } : undefined
}

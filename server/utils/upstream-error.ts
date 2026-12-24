const MAX_EXCERPT_LENGTH = 500

/**
 * Makes a provider error body safe to log: one line, at most 500 characters, HTML omitted and
 * token-like values redacted. Never put the result in an exception message, which should carry
 * only the provider, status and status text so that one failure groups as one error.
 */
export function excerptUpstreamBody(body: string): string {
  if (/<(!doctype|html|head|body)\b/i.test(body)) return '[HTML body omitted]'

  const line = body
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, 'Bearer [redacted]')
    // `access_token=…`, `"client_secret":"…"` and the like
    .replace(
      /((?:token|secret|password|authorization|api_?key|code)["']?\s*[:=]\s*["']?)[\w.~+/=-]{8,}/gi,
      '$1[redacted]'
    )
    // Unlabelled opaque strings: JWTs, hex and base64 tokens
    .replace(/[\w.-]{32,}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()

  return line.length > MAX_EXCERPT_LENGTH ? `${line.slice(0, MAX_EXCERPT_LENGTH - 1)}…` : line
}

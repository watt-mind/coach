/** WHOOP repeats a failed delivery for about an hour, so most deliveries are far younger. */
const EXPECTED_MAX_AGE_MS = 5 * 60 * 1000

/** Reads seconds or milliseconds since 1970, or an ISO date. */
function parseWebhookTimestamp(timestamp: string): number {
  if (!/^\d+(\.\d+)?$/.test(timestamp)) return Date.parse(timestamp)
  const value = Number(timestamp)
  return value < 1e11 ? value * 1000 : value
}

/**
 * Logs a signed delivery with an unusual timestamp. The delivery is accepted all the same: the
 * documentation of WHOOP and Oura does not say whether a repeated delivery gets a new timestamp.
 */
export function logUnusualWebhookTimestamp(provider: string, timestamp: string) {
  const age = Date.now() - parseWebhookTimestamp(timestamp)
  if (Math.abs(age) <= EXPECTED_MAX_AGE_MS) return
  console.warn(
    `[Webhook] ${provider} delivery with an unusual timestamp`,
    Number.isNaN(age) ? { timestamp } : { timestamp, ageSec: Math.round(age / 1000) }
  )
}

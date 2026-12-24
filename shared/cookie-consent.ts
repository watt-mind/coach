export const COOKIE_CONSENT_NAME = 'cw_cookie_consent'

/** After this the visitor is asked again. */
export const COOKIE_CONSENT_MAX_AGE = 60 * 60 * 24 * 180

export type CookieChoice = 'all' | 'essential'

export function parseCookieChoice(value: unknown): CookieChoice | null {
  return value === 'all' || value === 'essential' ? value : null
}

/** The cookies that Google Analytics sets: `_ga`, `_ga_<id>`, `_gid`, `_gat…`. */
export function isAnalyticsCookie(name: string) {
  return /^_(ga|gid|gat)(_|$)/.test(name)
}

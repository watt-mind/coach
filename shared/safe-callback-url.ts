import type { LocationQueryValue } from 'vue-router'

type CallbackQueryValue =
  LocationQueryValue | LocationQueryValue[] | string | string[] | undefined | null

function normalizeCallbackParam(callbackUrl: CallbackQueryValue): string | undefined {
  if (Array.isArray(callbackUrl)) {
    const first = callbackUrl.find((value) => value != null)
    return first ?? undefined
  }

  return callbackUrl ?? undefined
}

export function sanitizeCallbackUrl(
  callbackUrl: CallbackQueryValue,
  fallback = '/dashboard'
): string {
  const raw = normalizeCallbackParam(callbackUrl)
  if (!raw) return fallback

  // Browsers drop tabs and line breaks inside URLs, so the checks below would not see
  // the address that is actually opened.
  if (/\p{Cc}/u.test(raw)) {
    return fallback
  }

  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback
  }

  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    return fallback
  }

  if (trimmed.includes('\\')) {
    return fallback
  }

  return trimmed
}

/** Path of a callback to an app that asked who is signing in, or null for any other callback. */
export function appSignInCallback(callbackUrl: CallbackQueryValue): string | null {
  const raw = normalizeCallbackParam(callbackUrl)
  if (!raw) return null
  try {
    // next-auth hands out absolute addresses.
    const url = new URL(raw, 'http://localhost')
    const path = sanitizeCallbackUrl(`${url.pathname}${url.search}`, '')
    return /^\/(api\/)?oauth\/authorize\/?(\?|$)/.test(path) ? path : null
  } catch {
    return null
  }
}

import * as Sentry from '@sentry/nuxt'
import { SENTRY_DATA_COLLECTION } from './shared/sentry-data-collection'

// CW-601: same OAuth-credential scrubber as sentry.server.config.ts.
// The client rarely sees callback URLs, but a throw during the redirect
// (page still carrying ?code=...&state=...) would ship them via the
// client SDK too. Duplicated on purpose: both files are isolated Sentry
// entry points.
// It returns a copy, because console breadcrumbs hold the live objects that the app logged.
// `seen` maps each visited object to its copy, so a payload that refers back to itself ends
// the walk, and MAX_SCRUB_DEPTH ends it for a very long chain. Sentry keeps fewer levels.
const MAX_SCRUB_DEPTH = 15
const SECRET_NAMES = /^(code|state|token|email|access_token|refresh_token|id_token|client_secret)$/i
// Share links, plan access links and join codes give access to whoever has them.
const SECRET_PATHS =
  /(\/(?:share\/(?:(?:workouts|profile|plan|planned-workout|wellness|chat|nutrition)\/)?|(?:training-)?plans\/access\/|join\/|webhooks\/garmin\/))(?!(?:workouts|profile|plan|planned-workout|wellness|chat|nutrition)\b)[\w-]{4,}(?![\w.-])/g

function scrubSentryData<T>(value: T, seen = new WeakMap<object, unknown>(), depth = 0): T {
  if (typeof value === 'string') {
    return value
      .replace(SECRET_PATHS, '$1[Filtered]')
      .replace(/(^|[?&;])([^=?&#;\s]+)=([^&#;\s]*)/g, (match, separator: string, name: string) => {
        let decodedName: string
        try {
          decodedName = decodeURIComponent(name.replace(/\+/g, ' '))
        } catch {
          return match
        }
        return SECRET_NAMES.test(decodedName) ? `${separator}${name}=[Filtered]` : match
      }) as T
  }
  if (!value || typeof value !== 'object') return value
  if (seen.has(value)) return seen.get(value) as T

  // Sentry turns these into short labels itself, and a copy would not work as one.
  const isBrowserObject =
    typeof window !== 'undefined' &&
    ((value as unknown) === window || value instanceof Node || value instanceof Event)
  if (isBrowserObject) return value
  if (depth >= MAX_SCRUB_DEPTH) return (Array.isArray(value) ? '[Array]' : '[Object]') as T

  if (Array.isArray(value)) {
    const items: unknown[] = []
    seen.set(value, items)
    for (const item of value) items.push(scrubSentryData(item, seen, depth + 1))
    return items as T
  }

  const entries = Object.entries(value)
  if (value instanceof Error) {
    // Not enumerable on an error.
    entries.unshift(['name', value.name], ['message', value.message], ['stack', value.stack])
  }
  // Dates, maps and the like have nothing to scrub here.
  if (entries.length === 0) return value

  const copy: Record<string, unknown> = {}
  seen.set(value, copy)
  for (const [key, item] of entries) {
    if (SECRET_NAMES.test(key)) {
      copy[key] = '[Filtered]'
    } else if (depth === 0 && key === 'sdkProcessingMetadata') {
      // The SDK's own live objects, which it removes before sending.
      copy[key] = item
    } else {
      copy[key] = scrubSentryData(item, seen, depth + 1)
    }
  }
  return copy as T
}

const config = useRuntimeConfig()

if (!config.public.sentryEnabled || !config.public.sentryDsn) {
  // Sentry is disabled in local dev unless SENTRY_ENABLED=true.
} else {
  Sentry.init({
    dsn: config.public.sentryDsn as string,
    release: config.public.sentryRelease as string,
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    // The default since v11 sends spans on their own and skips
    // `beforeSendTransaction`, which scrubs credentials below.
    traceLifecycle: 'static',
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
    integrations: [
      // Session recordings need consent: app/plugins/cookie-consent.client.ts adds them.
      Sentry.consoleLoggingIntegration({ levels: ['warn', 'error'] })
    ],
    // CW-601: see sentry.server.config.ts — PII collection is not needed
    // for triage; turning it off is the stronger fix, scrubber stays as
    // defense-in-depth.
    dataCollection: SENTRY_DATA_COLLECTION,
    debug: false,
    environment: process.env.NODE_ENV || 'development',
    ignoreErrors: [
      'Object Not Found Matching Id:2, MethodName:update',
      'Object Not Found Matching Id:3, MethodName:update',
      '/api/auth/session',
      '/_nuxt/builds/meta/dev.json',
      'Failed to fetch dynamically imported module',
      'Importing a module script failed',
      'error loading dynamically imported module',
      'useLocalStorage is not defined',
      'getActivePinia()'
    ],
    beforeBreadcrumb(breadcrumb) {
      return scrubSentryData(breadcrumb)
    },
    beforeSendTransaction(event) {
      return scrubSentryData(event)
    },
    beforeSendSpan: Sentry.withStaticSpan((span) => scrubSentryData(span)),
    beforeSend(event) {
      const message = event.exception?.values?.[0]?.value || event.message || ''
      if (typeof message === 'string') {
        if (message === 'Page not found' && event.request?.url?.includes('/documentation/')) {
          return null
        }
        if (message.includes('Failed to parse JSON file') && message.includes('hero.json')) {
          return null
        }
      }
      return scrubSentryData(event)
    }
  })
}

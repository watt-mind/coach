import * as Sentry from '@sentry/nuxt'
import { isAnalyticsCookie } from '#shared/cookie-consent'

function deleteAnalyticsCookies() {
  const names = document.cookie
    .split(';')
    .map((part) => part.split('=')[0]!.trim())
    .filter(isAnalyticsCookie)

  // Google sets them on the highest domain it can, which the browser doesn't tell.
  const labels = window.location.hostname.split('.')
  const domains = labels.map((_, index) => labels.slice(index).join('.'))
  for (const name of names) {
    document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`
    for (const domain of domains) {
      document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; domain=${domain}`
    }
  }
}

/** Starts Google Analytics and the session recordings of Sentry once the visitor has agreed. */
export default defineNuxtPlugin((nuxtApp) => {
  const { choice } = useCookieConsent()
  const { initialize } = useGtag()

  watch(
    choice,
    (value, previous) => {
      if (value === 'all') {
        nuxtApp.runWithContext(() => initialize())
        Sentry.getClient()?.addIntegration(Sentry.replayIntegration())
        return
      }

      deleteAnalyticsCookies()
      if (previous === 'all') {
        // Loaded scripts can't be unloaded, so withdrawing consent starts the page afresh.
        sessionStorage.removeItem('sentryReplaySession')
        window.location.reload()
      }
    },
    { immediate: true }
  )
})

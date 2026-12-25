import {
  COOKIE_CONSENT_NAME,
  isAnalyticsCookie,
  parseCookieChoice,
  type CookieChoice
} from '#shared/cookie-consent'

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
  const choice = useState<CookieChoice | null>('cookie-consent')
  const cookie = useCookie<string | null>(COOKIE_CONSENT_NAME, { readonly: true })
  const { initialize, disableAnalytics } = useGtag()
  const { id, tags = [] } = useRuntimeConfig().public.gtag
  let replayRequested = false

  function deleteStoredData() {
    deleteAnalyticsCookies()
    sessionStorage.removeItem('sentryReplaySession')
  }

  function enableReplay() {
    if (replayRequested) return
    replayRequested = true
    onNuxtReady(() => {
      if (choice.value !== 'all') return
      void import('~/utils/sentry-replay').then(({ startSentryReplay }) => {
        if (choice.value === 'all') startSentryReplay()
      })
    })
  }

  async function withdraw() {
    replayRequested = false
    for (const tag of [id, ...tags]) {
      const tagId = typeof tag === 'string' ? tag : tag.id
      if (tagId) disableAnalytics(tagId)
    }
    // Without `flush: false` the last part of the recording would still be sent.
    const { stopSentryReplay } = await import('~/utils/sentry-replay')
    await stopSentryReplay()
    deleteStoredData()
    // The answer has to be in its cookie before the page reads it again.
    await nextTick()
    // Loaded scripts can't be unloaded.
    window.location.reload()
  }

  // The page can be an old copy from the browser's cache, for example after "Back".
  choice.value = parseCookieChoice(cookie.value)

  watch(
    choice,
    (value, previous) => {
      if (value === 'all') {
        nuxtApp.runWithContext(() => initialize())
        enableReplay()
      } else if (previous === 'all') {
        void withdraw()
      } else {
        deleteStoredData()
      }
    },
    { immediate: true }
  )

  // An answer given in another tab counts here too.
  watch(cookie, (value) => {
    choice.value = parseCookieChoice(value)
  })
})

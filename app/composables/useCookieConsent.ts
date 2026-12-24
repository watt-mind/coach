import {
  COOKIE_CONSENT_MAX_AGE,
  COOKIE_CONSENT_NAME,
  parseCookieChoice,
  type CookieChoice
} from '#shared/cookie-consent'

/** The visitor's answer to the cookie banner. Nothing optional may run before it is 'all'. */
export function useCookieConsent() {
  const cookie = useCookie<string | null>(COOKIE_CONSENT_NAME, {
    maxAge: COOKIE_CONSENT_MAX_AGE,
    sameSite: 'lax',
    path: '/'
  })
  const choice = useState<CookieChoice | null>('cookie-consent', () =>
    parseCookieChoice(cookie.value)
  )
  const isReopened = useState('cookie-consent-reopened', () => false)

  return {
    choice: readonly(choice),
    isOpen: computed(() => choice.value === null || isReopened.value),
    isReopened: readonly(isReopened),
    choose(value: CookieChoice) {
      cookie.value = value
      choice.value = value
      isReopened.value = false
    },
    reopen() {
      isReopened.value = true
    },
    close() {
      isReopened.value = false
    }
  }
}

/**
 * Whether this is a phone, for the first drawing on the server, which can't measure the screen.
 * After mounting, a media query knows better.
 */
export function useIsPhoneHint() {
  return useState('is-phone', () =>
    import.meta.server
      ? /Mobi/i.test(useRequestHeaders(['user-agent'])['user-agent'] ?? '')
      : window.matchMedia('(max-width: 767px)').matches
  )
}

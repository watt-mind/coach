import { ACCOUNT_CHANGED_CODE, EXPECTED_USER_HEADER } from '#shared/account-guard'
import { useCoachingStore } from '../stores/coaching'
import { reloadForChangedAccount } from '../utils/account-changed'

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS']
// Ending impersonation has to work from a page whose account is out of date.
const UNCHECKED_PATHS = ['/api/admin/stop-impersonation']
const IMPERSONATION_META_COOKIE = 'auth.impersonation_meta'

/** Whether the impersonation cookie, as it is now, names this user. */
function impersonationCookieNames(userId: string): boolean {
  const entry = document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith(`${IMPERSONATION_META_COOKIE}=`))
  if (!entry) return false
  try {
    const value = decodeURIComponent(entry.slice(IMPERSONATION_META_COOKIE.length + 1))
    return JSON.parse(value)?.impersonatedUserId === userId
  } catch {
    return false
  }
}

export default defineNuxtPlugin(() => {
  // On the server `globalThis.fetch` is shared by all requests, so one coach's athlete must
  // never be attached to it. Server-side reads forward the act-as cookie instead.
  if (import.meta.server) return

  const coachingStore = useCoachingStore()
  const { data: session } = useAuth()

  // The account this page was loaded for. The cookies and the session can change in another tab
  // while the forms here still hold the first account's data, so it is read once. Like on the
  // server, impersonation comes before athlete mode.
  const loadedActingAs = coachingStore.actingAsUserId
  const loadedImpersonated = useCookie<{ impersonatedUserId?: string } | null>(
    IMPERSONATION_META_COOKIE,
    { readonly: true }
  ).value?.impersonatedUserId
  const loadedOverride = loadedImpersonated || loadedActingAs
  let ownUserId: string | undefined
  watch(
    () => (session.value?.user as { id?: string } | undefined)?.id,
    (id) => {
      ownUserId ||= id
    },
    { immediate: true }
  )

  function onAccountChanged() {
    // This tab is switching accounts itself and already navigates.
    if (coachingStore.actingAsUserId !== loadedActingAs) return

    reloadForChangedAccount(() => {
      // The cookie still names this athlete, so the coach has no access any more.
      if (loadedActingAs && coachingStore.readStoredActingAs() === loadedActingAs) {
        coachingStore.clearActingAs()
      }
      // The same for impersonation: left in place, every write would be refused again.
      if (loadedImpersonated && impersonationCookieNames(loadedImpersonated)) {
        document.cookie = `${IMPERSONATION_META_COOKIE}=; path=/; max-age=0; SameSite=Lax`
      }
    })
  }

  // `$fetch` is bound when its module loads, so replacing the global one would not reach the
  // components. All of them, and the chat transport, end in `fetch`.
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined
    const url = new URL(request?.url ?? String(input), window.location.href)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return originalFetch(input, init)
    }

    const headers = new Headers(init?.headers ?? request?.headers)
    if (coachingStore.actingAsUserId) {
      headers.set('x-act-as-user', coachingStore.actingAsUserId)
    }
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const expectedUserId = loadedOverride || ownUserId
    if (
      expectedUserId &&
      !READ_METHODS.includes(method) &&
      !UNCHECKED_PATHS.includes(url.pathname)
    ) {
      headers.set(EXPECTED_USER_HEADER, expectedUserId)
    }

    const response = await originalFetch(input, { ...init, headers })
    if (response.status === 409) {
      const body = await response
        .clone()
        .json()
        .catch(() => null)
      if (body?.data?.code === ACCOUNT_CHANGED_CODE) onAccountChanged()
    }
    return response
  }
})

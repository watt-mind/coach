import { defineStore, skipHydrate } from 'pinia'

const ACT_AS_COOKIE_NAME = 'coach_wattz_act_as_user'
const ACT_AS_DASHBOARD_PATH = '/dashboard'

/** The act-as cookie is the only copy of the identity that the server reads. */
function readActAsCookie(): string | null {
  return (
    useCookie<string | null>(ACT_AS_COOKIE_NAME, {
      readonly: true,
      decode: decodeURIComponent
    }).value || null
  )
}

/** The name saved with this athlete's id, or the id when none was saved for it. */
function readActAsName(userId: string | null): string | null {
  if (!import.meta.client) return userId
  try {
    const savedId = localStorage.getItem('coaching_act_as_id')
    if (userId && savedId === userId) {
      return localStorage.getItem('coaching_act_as_name') || userId
    }
    // Left over from an act-as session whose cookie is gone.
    if (!userId && savedId) {
      localStorage.removeItem('coaching_act_as_id')
      localStorage.removeItem('coaching_act_as_name')
    }
  } catch {
    // Storage is unavailable; the cookie decides anyway.
  }
  return userId
}

function persistActAsCookie(userId: string | null) {
  if (!import.meta.client) return

  if (!userId) {
    document.cookie = `${ACT_AS_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`
    return
  }

  document.cookie = `${ACT_AS_COOKIE_NAME}=${encodeURIComponent(userId)}; path=/; SameSite=Lax`
}

/**
 * Hard-navigate so identity-scoped Pinia caches (user, profile, entitlements)
 * are wiped and re-fetched under the new act-as (or restored coach) identity.
 */
function hardResetForIdentityChange(path?: string) {
  if (!import.meta.client) return

  if (path) {
    window.location.assign(path)
    return
  }

  window.location.reload()
}

export interface PendingActAsRequest {
  userId: string
  userName: string
}

export const useCoachingStore = defineStore('coaching', () => {
  // Both the server render and the browser start from the cookie, so they agree on
  // `isCoachingMode` (CW-644). It only states intent: the server checks the coaching
  // relationship on every request.
  //
  // `skipHydrate` keeps Pinia from replacing these with the server-rendered payload, which
  // does not know the saved name and may be older than the cookie (CW-637).
  const cookieUserId = readActAsCookie()
  const actingAsUserId = skipHydrate(ref<string | null>(cookieUserId))
  const actingAsUserName = skipHydrate(ref<string | null>(readActAsName(cookieUserId)))

  /**
   * Act-as switches identity for the whole app and survives reloads, so it is
   * never entered on a single click. Every trigger stages the request here and
   * `CoachingBanner` renders the confirmation that commits it (CW-541).
   */
  const pendingActAs = ref<PendingActAsRequest | null>(null)

  const isCoachingMode = computed(() => !!actingAsUserId.value)
  const hasPendingActAsRequest = computed(() => !!pendingActAs.value)

  function commitActingAs(userId: string, userName: string) {
    actingAsUserId.value = userId
    actingAsUserName.value = userName
    if (import.meta.client) {
      localStorage.setItem('coaching_act_as_id', userId)
      localStorage.setItem('coaching_act_as_name', userName)
      persistActAsCookie(userId)
      // Mirror stopActingAs: full navigation clears stale coach identity UI
      hardResetForIdentityChange(ACT_AS_DASHBOARD_PATH)
    }
  }

  /**
   * Stage an act-as request. Does NOT change identity — it opens the global
   * confirmation. Every "act as athlete" trigger in the app calls this.
   */
  function startActingAs(userId: string, userName: string) {
    pendingActAs.value = { userId, userName }
  }

  /** Commit the staged request. No-op when nothing is pending. */
  function confirmActingAs() {
    const pending = pendingActAs.value
    if (!pending) return
    pendingActAs.value = null
    commitActingAs(pending.userId, pending.userName)
  }

  /** Dismiss the staged request without changing identity. */
  function cancelActingAs() {
    pendingActAs.value = null
  }

  /** Drop every trace of act-as: in-memory state, both localStorage keys, the cookie. */
  function clearActingAs() {
    actingAsUserId.value = null
    actingAsUserName.value = null
    pendingActAs.value = null
    if (import.meta.client) {
      // Clear the cookie FIRST, and in a `finally` so a storage exception cannot
      // skip it. The cookie is the only one of the three the *server* reads, so
      // if a `removeItem` throws (storage disabled or over quota) with the
      // cookie still set, the server keeps impersonating while the client
      // believes it exited — and, with no client state left, renders no exit
      // affordance. That is the half-impersonating state this ticket exists to
      // eliminate, so it must not be reachable through the exit path itself.
      try {
        persistActAsCookie(null)
      } finally {
        localStorage.removeItem('coaching_act_as_id')
        localStorage.removeItem('coaching_act_as_name')
      }
    }
  }

  function stopActingAs() {
    clearActingAs()
    // Force reload to clear all states and re-fetch session
    hardResetForIdentityChange()
  }

  /** The athlete in the cookie now, which another tab may have changed. */
  function readStoredActingAs(): string | null {
    const entry = document.cookie
      .split('; ')
      .find((cookie) => cookie.startsWith(`${ACT_AS_COOKIE_NAME}=`))
    return entry ? decodeURIComponent(entry.slice(ACT_AS_COOKIE_NAME.length + 1)) || null : null
  }

  return {
    actingAsUserId,
    actingAsUserName,
    pendingActAs,
    isCoachingMode,
    hasPendingActAsRequest,
    startActingAs,
    confirmActingAs,
    cancelActingAs,
    clearActingAs,
    stopActingAs,
    readStoredActingAs
  }
})

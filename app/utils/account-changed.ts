const RELOAD_KEY = 'account-changed-reload'
const NOTICE_KEY = 'account-changed-notice'
const RELOAD_INTERVAL_MS = 10_000

/** Reloads the page for the account that is active now, but never in a loop. */
export function reloadForChangedAccount(beforeReload: () => void) {
  const now = Date.now()
  try {
    if (now - Number(sessionStorage.getItem(RELOAD_KEY) || 0) < RELOAD_INTERVAL_MS) return

    sessionStorage.setItem(RELOAD_KEY, String(now))
    sessionStorage.setItem(NOTICE_KEY, '1')
  } catch {
    // Without storage, only the age of the page can tell that it was not just reloaded.
    if (performance.now() < RELOAD_INTERVAL_MS) return
  }
  beforeReload()
  window.location.reload()
}

/** Whether the last load was such a reload; true once. */
export function takeAccountChangedNotice(): boolean {
  try {
    const pending = sessionStorage.getItem(NOTICE_KEY) === '1'
    sessionStorage.removeItem(NOTICE_KEY)
    return pending
  } catch {
    return false
  }
}

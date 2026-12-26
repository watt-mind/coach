const KEY = 'cw_pending_join'
const MAX_AGE_MS = 30 * 60 * 1000

/** The visitor pressed Join while signed out; sign-in brings them back to `/join/CODE?accept=1`. */
export function rememberPendingJoin(code: string) {
  try {
    sessionStorage.setItem(KEY, `${Date.now()}:${code.toUpperCase()}`)
  } catch {
    // Without storage they press Accept once more after signing in.
  }
}

/** True once, if this visitor asked to join with this code before signing in. */
export function takePendingJoin(code: string) {
  try {
    const [at, pending] = (sessionStorage.getItem(KEY) ?? '').split(':')
    const isPending = pending === code.toUpperCase() && Date.now() - Number(at) < MAX_AGE_MS
    if (isPending) sessionStorage.removeItem(KEY)
    return isPending
  } catch {
    return false
  }
}

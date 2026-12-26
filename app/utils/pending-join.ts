const KEY = 'cw_pending_join'

/** The visitor pressed Join while signed out; sign-in brings them back to `/join/CODE?accept=1`. */
export function rememberPendingJoin(code: string) {
  try {
    sessionStorage.setItem(KEY, code.toUpperCase())
  } catch {
    // Without storage they press Accept once more after signing in.
  }
}

/** True once, if this visitor asked to join with this code before signing in. */
export function takePendingJoin(code: string) {
  try {
    const isPending = sessionStorage.getItem(KEY) === code.toUpperCase()
    if (isPending) sessionStorage.removeItem(KEY)
    return isPending
  } catch {
    return false
  }
}

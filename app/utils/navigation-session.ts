const refreshes = new WeakMap<object, Promise<void>>()

/** Vue Router passes the same destination object to the guards of one navigation. */
export function refreshNavigationSession(to: object, getSession: () => Promise<unknown>) {
  const pending = refreshes.get(to)
  if (pending) return pending

  const refresh = getSession().then(
    () => {},
    () => {
      // A later guard can retry after a failed read.
      refreshes.delete(to)
    }
  )
  refreshes.set(to, refresh)
  return refresh
}

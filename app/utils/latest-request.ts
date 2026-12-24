/**
 * Tracks overlapping requests so only the newest one, for the key it started with, is applied.
 */
export function createLatestRequest<K>(getKey: () => K) {
  let latest = 0

  return {
    begin() {
      const ticket = ++latest
      const key = getKey()
      return () => ticket === latest && key === getKey()
    }
  }
}

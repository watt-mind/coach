function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readClaimFlag(
  key: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): boolean {
  const store = getStorage(storage)
  if (!store) return false
  try {
    return store.getItem(key) === '1'
  } catch {
    return false
  }
}

export function writeClaimFlag(
  key: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): void {
  const store = getStorage(storage)
  if (!store) return
  try {
    store.setItem(key, '1')
  } catch {
    // Storage quota or private browsing restrictions — ignore safely
  }
}

export function clearClaimFlag(
  key: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): void {
  const store = getStorage(storage)
  if (!store) return
  try {
    store.removeItem(key)
  } catch {
    // Ignore storage removal errors
  }
}

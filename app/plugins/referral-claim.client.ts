import { clearClaimFlag, readClaimFlag, writeClaimFlag } from '~/utils/claim-storage'

/**
 * After OAuth signup, claim any pending `cw_via` cookie if auth-event attribution missed it.
 * `cw_via` is httpOnly, so we retry on auth changes and /join?via= landings (cookie set server-side).
 */
export default defineNuxtPlugin(() => {
  const { data, status } = useAuth()
  const route = useRoute()
  const claimed = useState('referral-claim-attempted', () => false)
  const inFlight = useState('referral-claim-in-flight', () => false)

  const getStorageKey = () => {
    const userId = (data.value?.user as any)?.id
    return userId ? `cw_referral_claim_checked_${userId}` : null
  }

  const getSessionStorage = () => {
    if (typeof window === 'undefined') return null
    try {
      return window.sessionStorage
    } catch {
      return null
    }
  }

  async function tryClaim() {
    if (status.value !== 'authenticated' || claimed.value || inFlight.value) return

    const storageKey = getStorageKey()
    if (
      storageKey &&
      (readClaimFlag(storageKey) || readClaimFlag(storageKey, getSessionStorage()))
    ) {
      claimed.value = true
      return
    }

    inFlight.value = true
    try {
      const { status: result } = await ($fetch as any)('/api/referrals/claim', { method: 'POST' })
      claimed.value = true
      if (storageKey) {
        if (result !== 'ignored') {
          writeClaimFlag(storageKey)
        } else {
          writeClaimFlag(storageKey, getSessionStorage())
        }
      }
    } catch {
      // Leave claimed false so logout/re-auth or /join?via= can retry.
    } finally {
      inFlight.value = false
    }
  }

  watch(
    () => [status.value, (data.value?.user as any)?.id] as const,
    ([nextStatus]) => {
      if (nextStatus !== 'authenticated') {
        claimed.value = false
        return
      }
      void tryClaim()
    },
    { immediate: true }
  )

  // Cookie is httpOnly; a /join?via= navigation is when it may appear after first auth tick.
  watch(
    () => [route.path, typeof route.query.via === 'string' ? route.query.via : ''] as const,
    ([path, via]) => {
      if (status.value !== 'authenticated' || !via) return
      if (path !== '/join' && !path.startsWith('/join/')) return
      const storageKey = getStorageKey()
      if (storageKey) {
        clearClaimFlag(storageKey)
        clearClaimFlag(storageKey, getSessionStorage())
      }
      claimed.value = false
      void tryClaim()
    }
  )
})

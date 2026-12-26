import { readClaimFlag, writeClaimFlag } from '~/utils/claim-storage'

export default defineNuxtPlugin(() => {
  if (import.meta.server) return

  const { data } = useAuth()
  const { trackAccountCreated } = useAnalytics()
  const { choice } = useCookieConsent()

  watch(
    () => (choice.value === 'all' ? data.value?.user?.id : undefined),
    async (userId) => {
      if (!userId) return

      const storageKey = `cw_account_created_claimed_${userId}`
      if (readClaimFlag(storageKey)) return

      try {
        const result = (await ($fetch as any)('/api/user/analytics/account-created-claim', {
          method: 'POST'
        })) as {
          claim: boolean
          method?: string
          entry_point?: string
        }

        // Persist the checked flag regardless of whether a new-account claim was present so
        // existing users do not re-POST on every new tab or session.
        writeClaimFlag(storageKey)

        if (!result.claim || !result.method) return

        trackAccountCreated(result.method, {
          entry_point: result.entry_point ?? 'oauth',
          source: 'client_claim'
        })
      } catch {
        // Non-blocking analytics fallback
      }
    },
    { immediate: true }
  )
})

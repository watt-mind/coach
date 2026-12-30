import { useIntervalFn, useNow } from '@vueuse/core'

export function useInviteExpiry() {
  const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 30_000) })
  return (invite: { expiresAt: string }) => new Date(invite.expiresAt) > now.value
}

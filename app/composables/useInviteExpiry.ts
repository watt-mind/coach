import { useNow } from '@vueuse/core'

export function useInviteExpiry() {
  const now = useNow({ interval: 30_000 })
  return (invite: { expiresAt: string }) => new Date(invite.expiresAt) > now.value
}

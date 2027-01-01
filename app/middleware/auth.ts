import { refreshNavigationSession } from '~/utils/navigation-session'
export default defineNuxtRouteMiddleware(async (to) => {
  const config = useRuntimeConfig()

  if (import.meta.dev && config.public.authBypassEnabled) {
    return
  }

  const { status, data, getSession, signOut } = useAuth()

  // Always refresh so session deletion / deactivatedAt from the DB is observed.
  await refreshNavigationSession(to, getSession)

  if (status.value === 'loading') {
    return
  }

  if (status.value !== 'authenticated') {
    return navigateTo(`/login?callbackUrl=${encodeURIComponent(to.fullPath)}`)
  }

  const deactivatedAt = (data.value?.user as { deactivatedAt?: string | Date | null } | undefined)
    ?.deactivatedAt

  if (deactivatedAt) {
    return leaveDeactivatedSession(to, signOut)
  }

  // The page holds the athlete's data: after signing out, Back must not bring it up again.
  if (import.meta.server) useResponseHeader('Cache-Control').value = 'private, no-store'
})

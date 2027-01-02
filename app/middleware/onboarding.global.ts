import { refreshNavigationSession } from '~/utils/navigation-session'
import { buildConsentGateRedirect } from '#shared/consent-redirect'
import { sanitizeCallbackUrl } from '#shared/safe-callback-url'

export default defineNuxtRouteMiddleware(async (to) => {
  const { status, data, getSession, signOut } = useAuth()

  // Check for deactivation even on pages with no named auth guard.
  await refreshNavigationSession(to, getSession)

  if (status.value === 'loading') return

  if (status.value !== 'authenticated') return

  const user = data.value?.user as
    | {
        termsAcceptedAt?: string | null
        isDeveloperAccount?: boolean
        deactivatedAt?: string | Date | null
      }
    | undefined

  if (user?.deactivatedAt) {
    return leaveDeactivatedSession(to, signOut)
  }

  const termsAccepted = !!user?.termsAcceptedAt

  if (!termsAccepted) {
    if (to.path === '/onboarding' || to.path === '/onboarding/developer') return

    if (to.path === '/terms' || to.path === '/privacy') return

    // Confirming a sign-in from the app may be about another account than this one.
    if (to.path === '/auth/handoff') return

    if (to.path === '/join' || to.path.startsWith('/join/')) return

    const redirect = buildConsentGateRedirect(to.fullPath)
    return navigateTo(
      redirect ? { path: '/onboarding', query: { redirect } } : { path: '/onboarding' }
    )
  }

  if (to.path === '/onboarding/developer') return navigateTo('/developer')

  // A developer account gives the health consent here to become an athlete account.
  if (to.path === '/onboarding' && user?.isDeveloperAccount) return

  if (to.path === '/onboarding' && to.query.testing !== '1') {
    const redirect = sanitizeCallbackUrl(to.query.redirect)
    return navigateTo(redirect)
  }

  if (to.path === '/onboarding/restart') return
})

import { appSignInCallback } from '#shared/safe-callback-url'

export default defineNuxtRouteMiddleware(async (to) => {
  const { status, data, getSession, signOut } = useAuth()

  await getSession().catch(() => null)

  if (status.value === 'loading') {
    return
  }

  const deactivatedAt = (data.value?.user as { deactivatedAt?: string | Date | null } | undefined)
    ?.deactivatedAt

  const isDeactivated = status.value === 'authenticated' && !!deactivatedAt
  const showsDeactivated = to.query.error === 'deactivated'

  if (isDeactivated && !(to.path === '/login' && showsDeactivated)) {
    return leaveDeactivatedSession(to, signOut)
  }

  // Surface deactivated-account messaging on the sign-in page (owned-path UX).
  if (import.meta.client && showsDeactivated) {
    const toast = useToast()
    toast.add({
      title: 'Account deactivated',
      description:
        'Your account has been deactivated. Contact support if you believe this is a mistake.',
      color: 'error'
    })
    if (isDeactivated) return

    const restQuery = { ...to.query }
    delete restQuery.error
    return navigateTo({ path: to.path, query: restQuery }, { replace: true })
  }

  if (isDeactivated) return

  // An app's sign-in that failed or was canceled goes back to its own page, which shows the reason.
  const failedAppSignIn = to.query.error ? appSignInCallback(to.query.callbackUrl) : null
  if (status.value !== 'authenticated' && failedAppSignIn) {
    return navigateTo({
      path: '/oauth/login',
      query: { ...to.query, callbackUrl: failedAppSignIn }
    })
  }

  // ?preview=1 keeps guest pages visible under AUTH_BYPASS_USER (local review only)
  if (status.value === 'authenticated' && to.query.preview !== '1') {
    // A sign-in for an app that failed: its own page shows the reason and can answer the app.
    const callbackUrl = appSignInCallback(to.query.callbackUrl)
    if (callbackUrl) {
      return navigateTo({ path: '/oauth/login', query: { ...to.query, callbackUrl } })
    }
    return navigateTo('/dashboard')
  }
})

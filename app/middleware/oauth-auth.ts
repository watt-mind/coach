export default defineNuxtRouteMiddleware(async (to) => {
  const { status, data, getSession, signOut } = useAuth()

  await getSession().catch(() => null)

  if (status.value === 'loading') {
    return
  }

  // Handle prompt=login: if user is authenticated, we sign them out first
  // to ensure they see the specialized OAuth login screen
  if (to.query.prompt === 'login' && status.value === 'authenticated') {
    // We remove the prompt from the URL to avoid an infinite loop of signouts
    const newQuery = { ...to.query }
    delete newQuery.prompt

    const targetUrl = {
      path: to.path,
      query: newQuery
    }

    // signout and redirect to the same page (which will then hit the unauthenticated block below)
    const nuxtApp = useNuxtApp()
    const callbackUrl = nuxtApp.$router.resolve(targetUrl).fullPath
    try {
      return await (signOut({ callbackUrl }) as Promise<void>)
    } catch {
      // Still signed in: the OAuth login page lets them pick another account or continue.
      return nuxtApp.runWithContext(() =>
        navigateTo(`/oauth/login?callbackUrl=${encodeURIComponent(callbackUrl)}`)
      )
    }
  }

  // If not authenticated, redirect to the specialized OAuth login page
  if (status.value !== 'authenticated') {
    return navigateTo(`/oauth/login?callbackUrl=${encodeURIComponent(to.fullPath)}`)
  }

  const deactivatedAt = (data.value?.user as { deactivatedAt?: string | Date | null } | undefined)
    ?.deactivatedAt

  if (deactivatedAt) {
    return leaveDeactivatedSession(to, signOut)
  }
})

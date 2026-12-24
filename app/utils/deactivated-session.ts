const DEACTIVATED_LOGIN_PATH = '/login?error=deactivated'

/**
 * Sign a deactivated account out and show why on the sign-in page. Reaching that page with the
 * session still there means that signing out failed, so it is shown without another attempt.
 */
export async function leaveDeactivatedSession(
  to: { path: string; query: Record<string, unknown> },
  signOut: ReturnType<typeof useAuth>['signOut']
) {
  if (to.path === '/login' && to.query.error === 'deactivated') return

  const nuxtApp = useNuxtApp()
  try {
    return await (signOut({ callbackUrl: DEACTIVATED_LOGIN_PATH }) as Promise<void>)
  } catch {
    return nuxtApp.runWithContext(() => navigateTo(DEACTIVATED_LOGIN_PATH))
  }
}

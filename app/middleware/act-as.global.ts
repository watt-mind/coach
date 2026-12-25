/**
 * Acting as an athlete shows the app as that athlete sees it, so the coach's own admin and
 * coaching pages stay closed until they exit. Only the athlete can connect a provider, which the
 * app settings explain. The server decides on access itself.
 */
export default defineNuxtRouteMiddleware((to) => {
  const isConnectPage = /^\/connect-/i.test(to.path)
  if (!isConnectPage && !/^\/(admin|coaching)(\/|$)/i.test(to.path)) return
  if (useCoachingStore().isCoachingMode) {
    return navigateTo(isConnectPage ? '/settings/apps' : '/dashboard')
  }
})

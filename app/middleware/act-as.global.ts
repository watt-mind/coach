/**
 * Acting as an athlete shows the app as that athlete sees it, so the coach's own admin and
 * coaching pages stay closed until they exit. The server decides on access itself.
 */
export default defineNuxtRouteMiddleware((to) => {
  if (!/^\/(admin|coaching)(\/|$)/i.test(to.path)) return
  if (useCoachingStore().isCoachingMode) return navigateTo('/dashboard')
})

/**
 * Nuxt reloads by itself when the next page can't be loaded. This is for the parts a page loads on
 * demand, such as a dialog: a reload there would lose what the athlete has typed, so ask first.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  const router = useRouter()
  let navigating = false
  router.beforeEach(() => {
    navigating = true
  })
  router.afterEach(() => {
    navigating = false
  })
  router.onError(() => {
    navigating = false
  })

  nuxtApp.hook('app:chunkError', ({ error }) => {
    if (navigating) return
    console.warn('[ChunkError] A part of the page could not be loaded:', error)

    // Nothing is typed yet; reloadNuxtApp doesn't repeat itself within ten seconds
    if (nuxtApp.isHydrating) {
      reloadNuxtApp()
      return
    }

    const { $tolgee } = nuxtApp as any
    toast.add({
      id: 'page-part-failed',
      title: $tolgee.t({ key: 'page_part_failed_title', ns: 'common' }),
      description: $tolgee.t({ key: 'page_part_failed_description', ns: 'common' }),
      color: 'warning',
      duration: 0,
      actions: [
        {
          label: $tolgee.t({ key: 'error_page_reload', ns: 'common' }),
          color: 'neutral',
          variant: 'outline',
          onClick: () => reloadNuxtApp({ force: true })
        }
      ]
    })
  })
})

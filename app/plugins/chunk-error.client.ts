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

  // A failed prefetch of a link ends here too, but nothing is missing on the page then. Only a
  // component that can't be shown reaches vue:error, with the same error.
  const chunkErrors = new WeakSet<object>()
  nuxtApp.hook('app:chunkError', ({ error }) => {
    if (error && typeof error === 'object') chunkErrors.add(error)
  })

  nuxtApp.hook('vue:error', (error) => {
    if (navigating || !error || typeof error !== 'object' || !chunkErrors.has(error)) return
    console.warn('[ChunkError] A part of the page could not be loaded:', error)

    // Nothing is typed yet. Within ten seconds of a reload this does nothing, so ask then as well.
    if (nuxtApp.isHydrating) reloadNuxtApp()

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

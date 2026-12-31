import { afterEach } from 'vitest'

// The setup file of @nuxt/test-utils does nothing outside a browser environment, but
// loading it (Vue, Nuxt) cost every Node test file about 150ms.
if (typeof document !== 'undefined') {
  // Tolgee waits up to 1.2s for its browser extension. When a test file ends first, its
  // timer fires without a window and fails the whole run, so answer for the extension.
  window.addEventListener('message', ({ data }) => {
    if (data?.type === 'TOLGEE_READY') {
      window.postMessage({ type: 'TOLGEE_PLUGIN_READY' }, window.origin)
    }
  })
  // @ts-expect-error -- an alias that only exists in vitest.config.ts
  await import('#nuxt-test-setup')
  // What a page keeps for the next visit must not reach the next test of the file
  afterEach(async () => {
    const { clearPageState } = await import('../../app/composables/usePageLoad')
    const { tryUseNuxtApp } = await import('#app/nuxt')
    // Only the "nuxt" environment has an app
    tryUseNuxtApp()?.runWithContext(clearPageState)
  })
}

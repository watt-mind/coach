import { loadIcon } from '@nuxt/icon/runtime/components/css-runtime.js'

/**
 * The icons that come with the app sit in a chunk that the first new icon would load. Loaded ahead,
 * so that the icons of the next page are there together with the page.
 */
export default defineNuxtPlugin(() => {
  onNuxtReady(() => {
    void loadIcon('ph:plus-bold', -1).catch(() => {})
  })
})

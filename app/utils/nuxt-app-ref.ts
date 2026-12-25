import type { NuxtApp } from '#app'

let activeNuxtApp: NuxtApp | null = null

export function setActiveNuxtApp(nuxtApp: NuxtApp) {
  activeNuxtApp = nuxtApp
}

export function getActiveNuxtApp(): NuxtApp | null {
  return activeNuxtApp
}

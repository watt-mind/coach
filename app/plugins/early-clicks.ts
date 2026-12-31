import { EARLY_CLICK_SCRIPT, replayEarlyClick } from '~/utils/early-clicks'

export default defineNuxtPlugin((nuxtApp) => {
  if (import.meta.server) {
    useHead({ script: [{ innerHTML: EARLY_CLICK_SCRIPT, tagPriority: 'critical' }] })
    return
  }
  nuxtApp.hooks.hookOnce('app:suspense:resolve', () => void nextTick(replayEarlyClick))
})

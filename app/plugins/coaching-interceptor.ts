import { useCoachingStore } from '../stores/coaching'

export default defineNuxtPlugin(() => {
  // On the server `globalThis.$fetch` is shared by all requests, so one coach's athlete must
  // never be attached to it. Server-side reads forward the act-as cookie instead.
  if (import.meta.server) return

  const coachingStore = useCoachingStore()

  // Intercept all $fetch requests
  globalThis.$fetch = $fetch.create({
    onRequest({ options }) {
      if (coachingStore.actingAsUserId) {
        options.headers = {
          ...(options.headers as any),
          'x-act-as-user': coachingStore.actingAsUserId
        }
      }
    }
  })
})

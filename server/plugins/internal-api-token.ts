import {
  assertInternalApiTokenConfigured,
  isInternalApiBootCheckEnabled
} from '../utils/internal-api-token'

/** Reports a missing INTERNAL_API_TOKEN when the web service starts, not on the first call. */
export default defineNitroPlugin(() => {
  if (process.env.NITRO_BUILD || import.meta.prerender) return
  if (isInternalApiBootCheckEnabled()) assertInternalApiTokenConfigured({ service: 'web' })
})

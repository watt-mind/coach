import { safeRandomUUID } from './uuid'

/** How long after a failure the next attempt still counts as a repetition. */
const REPEAT_WINDOW_MS = 5 * 60 * 1000

/**
 * Hands a request that creates something its id. Trying the same again soon after a lost answer
 * sends the same id, so that the server finds what it has saved; after a success the id is a new
 * one.
 */
export function createRepeatable() {
  const attempts = new Map<string, { id: string; failedAt?: number }>()

  async function send<T>(key: string, create: (creationId: string) => Promise<T>) {
    let attempt = attempts.get(key)
    if (!attempt || (attempt.failedAt && Date.now() - attempt.failedAt > REPEAT_WINDOW_MS)) {
      attempt = { id: safeRandomUUID() }
      attempts.set(key, attempt)
    }
    try {
      const result = await create(attempt.id)
      attempts.delete(key)
      return result
    } catch (error: any) {
      attempt.failedAt = Date.now()
      // The id belongs to somebody else, such as the athlete a coach acted for before, or to a
      // plan that has ended.
      if (error?.statusCode === 409) attempts.delete(key)
      throw error
    }
  }

  /** Whoever sees the saved one on the calendar and adds it again wants another. */
  function forgetShown(shown: { id?: string }[] | null | undefined) {
    if (attempts.size === 0 || !Array.isArray(shown)) return
    const ids = new Set(shown.map((entry) => entry?.id))
    for (const [key, attempt] of attempts) if (ids.has(attempt.id)) attempts.delete(key)
  }

  return Object.assign(send, { forgetShown })
}

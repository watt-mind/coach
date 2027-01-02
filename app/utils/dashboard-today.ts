import type { OnboardingStatus } from '#shared/onboarding-status'

/** A complete page a moment later is better than one that fills up in front of the athlete. */
const DEADLINE_MS = 1000

/** Commit the three reads together. Nitro's internal fetch can finish after an abort. */
export async function fetchDashboardToday(
  request: ReturnType<typeof useRequestFetch>,
  connectLater: boolean
) {
  const controller = new AbortController()
  const options = { signal: controller.signal, retry: 0 }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), DEADLINE_MS)
    })
    const result = await Promise.race([
      deadline,
      Promise.all([
        request<OnboardingStatus>('/api/user/onboarding-status', {
          ...options,
          query: connectLater ? { connectLater: '1' } : undefined
        }),
        request<any[]>('/api/workouts/planned/today', options),
        request('/api/recommendations/today', options)
      ])
    ])
    if (!result) return null
    const [status, workouts, recommendation] = result
    if (!status || !Array.isArray(workouts)) return null
    return { status, workouts, recommendation: recommendation ?? null }
  } catch {
    // The usual client load retries without holding up the document.
    return null
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

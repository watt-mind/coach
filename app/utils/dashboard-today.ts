import type { OnboardingStatus } from '#shared/onboarding-status'
import { formatStressScore } from '#shared/training-load'
import { formatCompactDuration } from './duration'
import { todayAnswer } from './today-answer'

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
      timer = setTimeout(() => resolve(null), 300)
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

export function scheduledWorkoutSummary(workouts: any[], recommendation: unknown) {
  const { open, clearToTrain } = todayAnswer(workouts, recommendation)
  const [next] = open
  if (!clearToTrain || !next?.title) return null
  const details = [
    next.durationSec && formatCompactDuration(Math.round(next.durationSec / 60) * 60),
    next.tss && formatStressScore(next)
  ]
    .filter(Boolean)
    .join(' · ')
  return { title: next.title as string, details }
}

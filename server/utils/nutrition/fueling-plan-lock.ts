import { waitForSharedLock } from '../shared-lock'

const WAIT_MS = 10_000

/**
 * Lets the calculations that store fueling plans of one athlete take turns, across all processes.
 * Read everything inside `run`, or a slow one saves what an earlier calendar looked like. Take it
 * outside of transactions, and never inside of itself. When another one holds it for too long, the
 * calculation runs anyway: without it the day would keep its old targets for sure.
 */
export async function withFuelingPlanLock<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const release = await waitForSharedLock(`fueling-plan:${userId}`, {
    waitMs: WAIT_MS,
    busyError: () => new Error('Another fueling calculation is still running')
  }).catch((error) => {
    console.warn('[FuelingPlan] Continuing without the lock:', error)
    return null
  })
  try {
    return await run()
  } finally {
    await release?.()
  }
}

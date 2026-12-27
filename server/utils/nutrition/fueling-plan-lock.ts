import { waitForSharedLock } from '../shared-lock'

const WAIT_MS = 10_000

/**
 * Lets the calculations that store fueling plans of one athlete take turns, across all processes.
 * It only saves work: when another one holds it for too long, the calculation runs anyway, and the
 * one that saves last notices that the day changed since it was read and calculates it again (see
 * `saveFuelingPlan`). Take it outside of transactions, and never inside of itself.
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

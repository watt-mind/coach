import { waitForSharedLock } from './shared-lock'

export class PublishLockBusyError extends Error {
  constructor() {
    super('This workout is being published right now. Try again in a moment.')
    this.name = 'PublishLockBusyError'
  }
}

/**
 * Runs one publication of a workout to Intervals.icu at a time, across all processes. Read the
 * workout inside `run`, so that it sends the latest saved state and finds an event that the
 * previous holder created. Without Redis it runs unlocked: a missing lock must not stop publishing.
 */
export async function withPlannedWorkoutPublishLock<T>(
  workoutId: string,
  run: () => Promise<T>
): Promise<T> {
  const release = await waitForSharedLock(`intervals-publish:${workoutId}`, {
    waitMs: 20_000,
    busyError: () => new PublishLockBusyError()
  })
  try {
    return await run()
  } finally {
    await release?.()
  }
}

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { triggerWorkoutDeduplicationIfEnabled } from '../../../../server/utils/trigger-workout-deduplication'
import { shouldAutoDeduplicateWorkoutsAfterIngestion } from '../../../../server/utils/ingestion-settings'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn().mockResolvedValue({ id: 'redis:run-1' })
}))

vi.mock('../../../../server/utils/ingestion-settings', () => ({
  shouldAutoDeduplicateWorkoutsAfterIngestion: vi.fn().mockResolvedValue(true)
}))

describe('triggerWorkoutDeduplicationIfEnabled', () => {
  const userId = 'user-1'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(shouldAutoDeduplicateWorkoutsAfterIngestion).mockResolvedValue(true)
  })

  it('triggers deduplicate-workouts when enabled, once for imports in quick succession', async () => {
    const triggered = await triggerWorkoutDeduplicationIfEnabled(userId)

    expect(triggered).toBe(true)
    expect(dispatchTask).toHaveBeenCalledWith(
      'deduplicate-workouts',
      { userId, dryRun: false },
      {
        concurrencyKey: userId,
        tags: [`user:${userId}`],
        debounce: { key: userId, delaySec: 30 }
      }
    )
  })

  it('returns false when auto deduplication is disabled', async () => {
    vi.mocked(shouldAutoDeduplicateWorkoutsAfterIngestion).mockResolvedValue(false)

    const triggered = await triggerWorkoutDeduplicationIfEnabled(userId)

    expect(triggered).toBe(false)
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  triggerWorkoutDeduplicationIfEnabled,
  withWorkoutDeduplication
} from '../../../../server/utils/trigger-workout-deduplication'
import { shouldAutoDeduplicateWorkoutsAfterIngestion } from '../../../../server/utils/ingestion-settings'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn().mockResolvedValue({ id: 'redis:run-1' })
}))

const analysis = vi.hoisted(() => ({ isEnabled: vi.fn(async () => false) }))
vi.mock('../../../../server/utils/workout-analysis-enqueue', () => ({
  isAutomaticWorkoutAnalysisEnabled: analysis.isEnabled
}))

vi.mock('../../../../server/utils/ingestion-settings', () => ({
  shouldAutoDeduplicateWorkoutsAfterIngestion: vi.fn().mockResolvedValue(true)
}))

describe('withWorkoutDeduplication', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(shouldAutoDeduplicateWorkoutsAfterIngestion).mockResolvedValue(true)
  })

  it.each([
    ['after a sync that brought workouts', { userId: 'user-1' }, 1, 1],
    ['not after one without', { userId: 'user-1' }, 0, 0],
    ['not within a sync of all providers', { userId: 'user-1', partOfSyncAll: true }, 1, 0]
  ])('starts one %s', async (_name, payload, workouts, runs) => {
    const result = { success: true, counts: { workouts } }

    await expect(withWorkoutDeduplication(async () => result)(payload)).resolves.toBe(result)
    expect(dispatchTask).toHaveBeenCalledTimes(runs)
  })

  it('does not fail the sync', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('Redis is down'))
    const sync = withWorkoutDeduplication(async () => ({ counts: { workouts: 1 } }))

    await expect(sync({ userId: 'user-1' })).resolves.toEqual({ counts: { workouts: 1 } })
  })
})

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
      { userId, dryRun: false, automatic: true },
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

  it('still looks for workouts to analyze when only deduplication is disabled', async () => {
    vi.mocked(shouldAutoDeduplicateWorkoutsAfterIngestion).mockResolvedValue(false)
    analysis.isEnabled.mockResolvedValueOnce(true)

    expect(await triggerWorkoutDeduplicationIfEnabled(userId)).toBe(false)
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'deduplicate-workouts',
      { userId, dryRun: false, automatic: true, analysisOnly: true },
      expect.objectContaining({ debounce: { key: userId, delaySec: 30 } })
    )
  })
})

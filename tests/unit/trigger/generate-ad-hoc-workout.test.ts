import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runGenerateAdHocWorkout } from '../../../trigger/generate-ad-hoc-workout'

const h = vi.hoisted(() => ({ enqueue: vi.fn(), create: vi.fn() }))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn() },
  task: (config: unknown) => config
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi.fn().mockResolvedValue({ type: 'Ride', durationMinutes: 60 }),
  buildWorkoutSummary: vi.fn()
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    report: { findFirst: vi.fn() },
    goal: { findMany: vi.fn().mockResolvedValue([]) },
    plannedWorkout: { create: h.create }
  }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getByDate: vi.fn() }
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn() }
}))
vi.mock('../../../server/utils/date', () => ({
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getStartOfDaysAgoUTC: vi.fn(),
  formatUserDate: () => '2027-01-04',
  daysUntilStoredDay: vi.fn()
}))
vi.mock('../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: h.enqueue
}))
vi.mock('../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: vi.fn()
}))
vi.mock('../../../server/utils/task-registry', () => ({ registerTaskHandler: vi.fn() }))

const run = () => runGenerateAdHocWorkout({ userId: 'user-1', date: new Date() })

describe('ad-hoc workout structure allowance (CW-1150)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.create.mockResolvedValue({ id: 'pw-1' })
    h.enqueue.mockResolvedValue({ status: 'queued', runId: 'run-1' })
  })

  it('reserves a unit when it queues the structure run', async () => {
    await expect(run()).resolves.toMatchObject({ structure_generation: 'queued' })
    expect(h.enqueue).toHaveBeenCalledWith(expect.objectContaining({ quotaCheckedAtEnqueue: true }))
  })

  it('keeps the workout and does not fail the task when no allowance is left', async () => {
    h.enqueue.mockRejectedValue(Object.assign(new Error('Quota exceeded'), { quotaExceeded: true }))
    await expect(run()).resolves.toMatchObject({
      success: true,
      plannedWorkoutId: 'pw-1',
      structure_generation: 'failed',
      structure_error: 'Quota exceeded'
    })
    expect(h.create).toHaveBeenCalledTimes(1)
  })
})

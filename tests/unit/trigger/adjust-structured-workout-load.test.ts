import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAdjustStructuredWorkout } from '../../../trigger/adjust-structured-workout'

const mocks = vi.hoisted(() => ({
  findPlanned: vi.fn(),
  write: vi.fn(),
  handSetLoad: vi.fn()
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: async () => ({
    coachInstructions: 'Stay smooth.',
    steps: [
      { type: 'Active', name: 'Ride', durationSeconds: 3600, power: { value: 0.6, units: '%' } }
    ]
  }),
  buildConciseWorkoutSummary: () => '',
  buildWorkoutSummary: () => ''
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findUnique: mocks.findPlanned },
    strengthExerciseLibraryItem: { findMany: async () => [] }
  }
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: async () => ({ ftp: 300 }),
    getDefault: async () => null
  }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: async () => [] }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../server/utils/quotas/engine', () => ({
  checkQuota: async () => ({}),
  resolveEffectiveTierForUser: async () => null
}))
vi.mock('../../../server/utils/workout-ftp', () => ({ findShownFtp: async () => 300 }))
vi.mock('../../../server/utils/structure-generation-run-lifecycle', () => ({
  startStructureGenerationTask: async () => ({ stale: false }),
  finishStructureGenerationTask: vi.fn(),
  failStructureGenerationTaskFromPayload: vi.fn()
}))
vi.mock('../../../server/utils/template-load', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findAdjustedHandSetLoad: mocks.handSetLoad
}))
vi.mock('../../../server/utils/canonical-planned-workout-write', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  writeCanonicalPlannedWorkoutStructure: mocks.write
}))
vi.mock('../../../server/utils/planned-workout-service', () => ({
  takeOverPlannedWorkout: async () => {}
}))
vi.mock('../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: async () => {}
}))
vi.mock('../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

const stored = (tss: number) => ({
  id: 'w1',
  userId: 'user-1',
  type: 'Ride',
  title: 'Ride',
  date: new Date('2026-03-16'),
  durationSec: 3600,
  tss,
  generationRevision: 2,
  syncStatus: 'LOCAL_ONLY',
  externalId: 'adhoc-1',
  structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 3600 }] },
  user: { ftp: 300 }
})

describe('the load that is set while a session is adjusted', () => {
  beforeEach(() => vi.clearAllMocks())

  it('is read again when it changed before the steps were saved', async () => {
    mocks.findPlanned
      .mockResolvedValueOnce(stored(60))
      .mockResolvedValueOnce(stored(60))
      .mockResolvedValue(stored(45))
    mocks.handSetLoad.mockImplementation(async (current) => current.tss)
    mocks.write.mockResolvedValueOnce({ stale: true }).mockResolvedValue({ stale: false })

    await runAdjustStructuredWorkout({
      plannedWorkoutId: 'w1',
      generationRevision: 2,
      adjustments: {},
      generatorOverride: 'legacy_json',
      quotaCheckedAtEnqueue: true
    } as any)

    expect(mocks.write.mock.calls.map(([call]) => [call.expectedTss, call.extra.tss])).toEqual([
      [60, 60],
      [45, 45]
    ])
  })
})

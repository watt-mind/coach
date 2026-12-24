import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import {
  buildCanonicalPlannedWorkoutWriteData,
  writeCanonicalPlannedWorkoutStructure
} from '../../../../server/utils/canonical-planned-workout-write'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() }
  }
}))

/** 600 s at 3 m/s, without an explicit distance. */
const paced = { steps: [{ duration: 600, pace: { value: 3, units: 'm/s' } }] }
const easy = { steps: [{ duration: 600, rpe: 3 }] }

describe('distance of a time-based structure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.update).mockResolvedValue({ id: 'pw-1' } as any)
    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 1 } as any)
  })

  async function write(
    stored: { type: string | null; structuredWorkout?: unknown },
    options: Partial<Parameters<typeof writeCanonicalPlannedWorkoutStructure>[0]> = {}
  ) {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(stored as any)
    await writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId: 'pw-1',
      source: 'AI_GENERATION',
      structure: paced,
      expectedGenerationRevision: 1,
      ...options
    })
    return vi.mocked(prisma.plannedWorkout.updateMany).mock.lastCall![0].data.distanceMeters
  }

  it('is inferred from the pace for a stored run', async () => {
    expect(await write({ type: 'Run' })).toBe(1800)
  })

  it('stays unset for other sports', async () => {
    expect(await write({ type: 'Ride' })).toBeUndefined()
  })

  it('follows the new type when an edit changes it with the structure', async () => {
    expect(await write({ type: 'Ride' }, { workoutType: 'Run' })).toBe(1800)
  })

  it('is cleared when the pace targets are removed from a run', async () => {
    expect(await write({ type: 'Run', structuredWorkout: paced }, { structure: easy })).toBeNull()
  })

  it('is inferred for a workout that is not stored yet', () => {
    const build = (workoutType?: string) =>
      buildCanonicalPlannedWorkoutWriteData({
        source: 'AI_GENERATION',
        structure: paced,
        workoutType
      }).data.distanceMeters

    expect(build('TrailRun')).toBe(1800)
    expect(build()).toBeUndefined()
  })
})

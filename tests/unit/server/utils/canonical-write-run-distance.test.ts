import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import {
  buildCanonicalPlannedWorkoutWriteData,
  writeCanonicalPlannedWorkoutStructure
} from '../../../../server/utils/canonical-planned-workout-write'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    workoutStructureGenerationRun: { updateMany: vi.fn() }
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
    stored: { type: string | null; structuredWorkout?: unknown; distanceMeters?: number },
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

  it.each([
    [3600, 64, 0.8],
    [1800, 28, 0.75]
  ])(
    'keeps an unrated load on a cue edit and recalculates a changed duration of %i',
    async (durationSeconds, tss, workIntensity) => {
      const step = { type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }
      const previous = {
        type: 'Ride',
        durationSec: 3600,
        tss: 64,
        workIntensity: 0.8,
        structuredWorkout: { steps: [step] }
      }
      await write(previous, {
        source: 'MANUAL_EDIT',
        structure: { steps: [{ ...step, name: 'Steady', durationSeconds }] }
      })
      expect(vi.mocked(prisma.plannedWorkout.updateMany).mock.lastCall![0].data).toMatchObject({
        tss,
        workIntensity
      })
    }
  )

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

  describe('of a run by heart rate', () => {
    const refs = { ftp: 0, lthr: 160, maxHr: 0, thresholdPace: 4 }
    const hrRun = (duration: number, extra = {}) => ({
      steps: [
        { duration, intent: 'warmup', rpe: 3, type: 'Warmup' },
        { duration, heartRate: { value: 0.8, units: 'LTHR' }, ...extra }
      ]
    })
    const options = { refs, structure: hrRun(600) }

    it('is estimated from the effort when it is generated', async () => {
      // 600 s at 72 % and 80 % of 4 m/s
      expect(await write({ type: 'Run' }, options)).toBe(3648)
    })

    it('keeps following the steps when they are edited', async () => {
      const edit = { ...options, source: 'MANUAL_EDIT' as const, structure: hrRun(1200) }
      const steps = hrRun(600, { distance: 2000 }).steps
      const complete = { steps: [{ ...steps[0], distance: 1700 }, steps[1]] }

      expect(await write({ type: 'Run', structuredWorkout: complete }, edit)).toBe(7296)
      expect(
        await write({ type: 'Run', structuredWorkout: hrRun(600), distanceMeters: 3648 }, edit)
      ).toBe(7296)
    })

    it('leaves a planned distance alone when steps are edited', async () => {
      const stored = { type: 'Run', structuredWorkout: hrRun(600), distanceMeters: 5000 }
      expect(await write(stored, { ...options, source: 'MANUAL_EDIT' })).toBeUndefined()
    })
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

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

  describe('for an athlete without a threshold of the author', () => {
    const watts = (value: number, durationSeconds = 3600) => ({
      type: 'Active',
      durationSeconds,
      power: { value, units: 'w' }
    })
    const share = { type: 'Active', durationSeconds: 2400, power: { value: 0.8, units: '%' } }
    const bpm = {
      type: 'Active',
      durationSeconds: 1200,
      heartRate: { value: 150, units: 'bpm' }
    }
    const pace = (value: number) => ({
      type: 'Active',
      durationSeconds: 3600,
      pace: { value, units: 'm/s' }
    })
    const save = async (
      type: string,
      before: any[],
      after: any[],
      stored: { tss: number; workIntensity: number },
      options: any = {}
    ) => {
      const previous = {
        type,
        durationSec: 3600,
        ...stored,
        structuredWorkout: { steps: before, ...options.previous }
      }
      await write(previous, {
        source: 'MANUAL_EDIT',
        structure: { steps: after },
        ...options.write
      })
      return vi.mocked(prisma.plannedWorkout.updateMany).mock.lastCall![0].data
    }

    it.each([
      ['a changed target', 'Ride', [watts(200)], [watts(240)], 0.8],
      [
        'an added step',
        'Ride',
        [watts(200)],
        [watts(200), { ...share, durationSeconds: 300 }],
        0.8
      ],
      ['a new name', 'Ride', [share, bpm], [{ ...share, name: 'Steady' }, bpm], 0.83],
      ['no change', 'Run', [pace(3.5)], [pace(3.4965)], 0.88]
    ])('keeps a load set by hand after %s', async (_edit, type, before, after, workIntensity) => {
      expect(await save(type, before, after, { tss: 137, workIntensity })).toMatchObject({
        tss: 137
      })
    })

    it.each([
      ['a mostly rated session', 'Ride', [share, bpm], [share, bpm], 69, 0.83],
      ['a pace in whole seconds', 'Run', [pace(3.5)], [pace(3.4965)], 77, 0.88],
      ['watts in whole numbers', 'Ride', [watts(200.4)], [watts(200)], 64, 0.8]
    ])(
      'keeps the load of %s that did not change',
      async (_c, type, before, after, tss, intensity) => {
        expect(await save(type, before, after, { tss, workIntensity: intensity })).toMatchObject({
          tss,
          workIntensity: intensity
        })
      }
    )

    it('calculates a load again after a pace changed by a second per km', async () => {
      const data = await save('Run', [pace(3.5)], [pace(3.4843)], { tss: 77, workIntensity: 0.88 })
      expect(data.tss).toBe(56)
    })

    it('calculates a load again once the athlete has the threshold', async () => {
      const snapshot = (thresholdWatts: number | null) => ({ power: { thresholdWatts } })
      const data = await save(
        'Ride',
        [watts(200), bpm],
        [watts(200), bpm],
        { tss: 80, workIntensity: 0.78 },
        {
          previous: { zoneProfileSnapshot: snapshot(null) },
          write: {
            zoneProfileSnapshot: snapshot(200),
            refs: { ftp: 200, lthr: 0, maxHr: 0, thresholdPace: 0 }
          }
        }
      )
      expect(data.tss).toBeGreaterThan(100)
    })
  })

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

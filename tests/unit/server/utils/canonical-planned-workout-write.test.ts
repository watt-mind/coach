import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import {
  buildCanonicalPlannedWorkoutWriteData,
  buildIntervalsImportPersistenceFields,
  buildTemplateStructureWriteData,
  persistIntervalsPlannedWorkoutImport,
  writeCanonicalPlannedWorkoutStructure
} from '../../../../server/utils/canonical-planned-workout-write'
import { computeStructuredWorkoutMetrics } from '../../../../server/utils/structured-workout-persistence'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'

vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).data = err.data
  return error
})

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    planAdherence: { deleteMany: vi.fn() },
    plannedWorkout: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    }
  }
}))

vi.mock('../../../../server/utils/planned-workout-structure-sync', async (load) => ({
  ...(await load<object>()),
  computeStructuredWorkoutHash: vi.fn((structure: unknown) => JSON.stringify(structure)),
  buildStructureEditFields: vi.fn((structure: unknown, source: string) => ({
    structuredWorkout: structure,
    lastStructureEditSource: source,
    structureHash: 'hash',
    modifiedLocally: source !== 'REMOTE_IMPORT',
    syncConflict: false
  }))
}))

vi.mock('../../../../server/utils/structured-workout-persistence', () => ({
  computeStructuredWorkoutMetrics: vi.fn(),
  getPendingSyncStatus: vi.fn((status?: string | null) => status || 'PENDING'),
  hasRenderableStructure: vi.fn(() => true),
  hasUnratedSteps: vi.fn(() => false)
}))

describe('canonical planned workout write', () => {
  describe('distance of a replaced structure', () => {
    const swimByDistance = { steps: [{ distance: 400 }, { distance: 200 }] }
    const swimByTime = { steps: [{ duration: 600, rpe: 4 }] }

    beforeEach(async () => {
      const actual = await vi.importActual<
        typeof import('../../../../server/utils/structured-workout-persistence')
      >('../../../../server/utils/structured-workout-persistence')
      vi.mocked(computeStructuredWorkoutMetrics).mockImplementation(
        actual.computeStructuredWorkoutMetrics
      )
      vi.mocked(prisma.plannedWorkout.update).mockResolvedValue({ id: 'pw-1' } as any)
    })

    async function writtenDistance(previous: unknown, structure: unknown) {
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
        type: 'Swim',
        structuredWorkout: previous
      } as any)
      await writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'pw-1',
        source: 'MANUAL_EDIT',
        incrementRevision: false,
        allowDiagnostics: true,
        structure
      })
      return vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data.distanceMeters
    }

    it('saves the numbers of an accepted event without steps, not as set by hand', async () => {
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
        type: 'Run',
        structuredWorkout: { steps: [{ distance: 1000 }] },
        distanceMeters: 1000
      } as any)
      const numbers = { tss: 20, workIntensity: 0.6, distanceMeters: 5000 }
      await writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'pw-1',
        source: 'INTERVALS_IMPORT',
        structure: { steps: [] },
        extra: numbers
      })
      const { data } = vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0]
      expect(data).toMatchObject(numbers)
      expect(data.structuredWorkout).not.toHaveProperty('isLoadHandSet')
    })

    it('keeps the provider distance through import and a manual save of a partly paced swim', async () => {
      const sportSettings = { thresholdPace: 1.25 }
      const structuredWorkout = {
        zoneProfileSnapshot: createZoneProfileSnapshot(sportSettings),
        steps: [
          { type: 'Warmup', durationSeconds: 900 },
          { type: 'Active', durationSeconds: 1200, pace: { units: 'Pace', value: 0.9 } },
          { type: 'Cooldown', durationSeconds: 600 }
        ]
      }
      const imported = buildIntervalsImportPersistenceFields({
        existingRecord: null,
        normalizedPlanned: {
          type: 'Swim',
          distanceMeters: 2600,
          durationSec: 2700,
          structuredWorkout
        },
        sportSettings,
        seenAt: new Date()
      })
      expect(imported.distanceMeters).toBe(2600)
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(imported as any)
      await writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'pw-1',
        source: 'MANUAL_EDIT',
        structure: imported.structuredWorkout,
        refs: { ...sportSettings, ftp: 0, lthr: 0, maxHr: 0 },
        incrementRevision: false
      })
      expect(
        vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data.distanceMeters
      ).toBeUndefined()
    })

    it.each(['Swim', 'Rowing'])(
      'keeps a stored %s total on adding a partly estimated set',
      async (type) => {
        const steps = [{ distance: 400 }, { durationSeconds: 300 }]
        vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
          type,
          structuredWorkout: { steps },
          distanceMeters: 1200
        } as any)
        await writeCanonicalPlannedWorkoutStructure({
          plannedWorkoutId: 'pw-1',
          source: 'MANUAL_EDIT',
          incrementRevision: false,
          structure: {
            steps: [...steps, { durationSeconds: 120, pace: { units: 'm/s', value: 1.25 } }]
          }
        })
        expect(
          vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data.distanceMeters
        ).toBeUndefined()
      }
    )

    describe.each(['Swim', 'Rowing'])('partly timed %s totals', (type) => {
      const session = (reps: number, paced = true) => ({
        steps: [
          { type: 'Warmup', durationSeconds: 300 },
          ...(reps ? [{ reps, steps: [{ distance: 100 }] }] : []),
          ...(paced ? [{ durationSeconds: 120, pace: { units: 'm/s', value: 1.25 } }] : [])
        ]
      })

      it.each([
        [1000, 20, 2000],
        [3000, 5, 2500],
        [800, 5, 500],
        [3000, 0, null],
        [3000, 10, undefined]
      ] as const)('adjusts a %s m total for %s repeats', async (distanceMeters, reps, expected) => {
        for (const paced of [true, false]) {
          vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
            type,
            structuredWorkout: session(10),
            distanceMeters
          } as any)
          await writeCanonicalPlannedWorkoutStructure({
            plannedWorkoutId: 'pw-1',
            source: 'MANUAL_EDIT',
            incrementRevision: false,
            structure: session(reps, paced)
          })
          expect(
            vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0].data.distanceMeters
          ).toBe(expected)
        }
      })
    })

    it.each([
      { completed: true },
      { completionStatus: 'COMPLETED' },
      { completedWorkouts: [{ id: 'w-1' }] }
    ])('keeps the planned totals of a done session (%j)', async (done) => {
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
        type: 'Swim',
        ...done
      } as any)
      await writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'pw-1',
        source: 'AI_GENERATION',
        allowDiagnostics: true,
        structure: swimByDistance,
        extra: { tss: 99 }
      })
      const { data } = vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0]
      expect(data.structuredWorkout).toBeDefined()
      for (const field of ['durationSec', 'distanceMeters', 'tss', 'workIntensity'] as const) {
        expect(data[field]).toBeUndefined()
      }
    })

    it('is cleared when the new steps have none', async () => {
      expect(await writtenDistance(swimByDistance, swimByTime)).toBeNull()
    })

    it('is replaced when the new steps have one', async () => {
      expect(await writtenDistance(swimByTime, swimByDistance)).toBe(600)
    })

    it('is cleared in templates', () => {
      expect(
        buildTemplateStructureWriteData({ structure: swimByTime }).data.distanceMeters
      ).toBeNull()
    })

    it.each([null, swimByTime])('is left alone when the old steps (%j) had none', async (old) => {
      expect(await writtenDistance(old, swimByTime)).toBeUndefined()
    })
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(computeStructuredWorkoutMetrics).mockReturnValue({
      durationSec: 3600,
      distanceMeters: 7288,
      tss: 72,
      workIntensity: 0.85
    })
  })

  it.each([
    ['PENDING', 'PENDING'],
    ['SYNCED', 'PENDING'],
    ['LOCAL_ONLY', undefined]
  ])(
    'writes only the structure when only its messages change (stored as %s)',
    async (stored, syncStatus) => {
      const steps = [{ duration: 3600, rpe: 4 }]
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
        type: 'Ride',
        structuredWorkout: { steps, isLoadHandSet: true },
        distanceMeters: 30000,
        durationSec: 3600,
        tss: 0,
        workIntensity: 0.7,
        syncStatus: stored
      } as any)
      vi.mocked(prisma.plannedWorkout.update).mockResolvedValue({ id: 'pw-1' } as any)
      const write = await writeCanonicalPlannedWorkoutStructure({
        plannedWorkoutId: 'pw-1',
        source: 'MANUAL_EDIT',
        incrementRevision: false,
        allowDiagnostics: true,
        messagesOnly: true,
        structure: { steps, messages: [{ timestamp: 1, text: 'Go' }] }
      })

      const { data } = vi.mocked(prisma.plannedWorkout.update).mock.lastCall![0] as any
      for (const field of ['durationSec', 'distanceMeters', 'tss', 'workIntensity']) {
        expect(data[field]).toBeUndefined()
      }
      expect(data.syncStatus).toBe(syncStatus)
      expect(data.structuredWorkout).toMatchObject({
        messages: [{ text: 'Go' }],
        isLoadHandSet: true
      })
      expect(write).toMatchObject({ previousSyncStatus: stored })
    }
  )

  it('builds atomic structure, metrics, hash, and revision fields together', () => {
    const snapshot = createZoneProfileSnapshot({
      thresholdPace: 2.75,
      paceZones: [{ min: 2.2, max: 2.4, name: 'Z2' }]
    })
    const { canonical, data } = buildCanonicalPlannedWorkoutWriteData({
      source: 'MANUAL_EDIT',
      structure: {
        steps: [
          {
            duration: 3600,
            pace: {
              metric: 'pace',
              kind: 'zone',
              zone: 2,
              rangeMps: { min: 2.2, max: 2.4 },
              units: 'm/s'
            }
          }
        ]
      },
      zoneProfileSnapshot: snapshot,
      refs: { ftp: 250, lthr: 170, maxHr: 190, thresholdPace: 2.75 }
    })

    expect(canonical?.schemaVersion).toBe(1)
    expect(data).toMatchObject({
      durationSec: 3600,
      distanceMeters: 7288,
      tss: 72,
      workIntensity: 0.85,
      structureRevision: { increment: 1 },
      syncStatus: 'PENDING'
    })
  })

  it('saves no mark of a hand-set library load, also from a canonical template', () => {
    vi.mocked(computeStructuredWorkoutMetrics).mockReturnValue({
      durationSec: 60,
      distanceMeters: 0,
      tss: 1,
      workIntensity: 0.8
    })
    const structure = {
      ...adaptStructuredWorkout({ steps: [{ durationSeconds: 60 }] }),
      isLoadHandSet: true
    }

    const { canonical, data } = buildTemplateStructureWriteData({ structure })

    expect(canonical).not.toHaveProperty('isLoadHandSet')
    expect(data.structuredWorkout).not.toHaveProperty('isLoadHandSet')
  })

  it('keeps a chosen load of 0 and its mark when the steps are edited', async () => {
    vi.mocked(computeStructuredWorkoutMetrics).mockReturnValue({ durationSec: 600, tss: 5 } as any)
    const steps = (value: number) => [{ durationSeconds: 600, power: { value, units: '%' } }]
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      type: 'Ride',
      tss: 0,
      structuredWorkout: { steps: steps(0.7), isLoadHandSet: true }
    } as any)
    vi.mocked(prisma.plannedWorkout.update).mockResolvedValue({} as any)

    await writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId: 'pw-1',
      source: 'MANUAL_EDIT',
      structure: { steps: steps(0.8) },
      incrementRevision: false
    })

    expect(vi.mocked(prisma.plannedWorkout.update).mock.calls.at(-1)![0].data).toMatchObject({
      tss: 0,
      structuredWorkout: { isLoadHandSet: true }
    })
  })

  it('rejects stale generation revision writes', async () => {
    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 0 } as any)
    const result = await writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId: 'pw-1',
      source: 'AI_GENERATION',
      structure: { steps: [{ duration: 600, power: { value: 0.7, units: '%' } }] },
      expectedGenerationRevision: 3
    })
    expect(result.stale).toBe(true)
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
  })

  it('writes only over the structure revision it was given', async () => {
    vi.mocked(computeStructuredWorkoutMetrics).mockReturnValue({ durationSec: 600, tss: 5 } as any)
    vi.mocked(prisma.plannedWorkout.update).mockRejectedValue(
      Object.assign(new Error('No record was found for an update.'), { code: 'P2025' })
    )
    const options = {
      plannedWorkoutId: 'pw-1',
      source: 'AI_GENERATION' as const,
      structure: { steps: [{ type: 'Active', durationSeconds: 600 }] }
    }

    await expect(
      writeCanonicalPlannedWorkoutStructure({ ...options, expectedStructureRevision: 3 })
    ).resolves.toMatchObject({ stale: true })
    expect(vi.mocked(prisma.plannedWorkout.update).mock.calls.at(-1)![0].where).toEqual({
      id: 'pw-1',
      structureRevision: 3
    })
    // Without a revision, a missing workout is still an error.
    await expect(writeCanonicalPlannedWorkoutStructure(options)).rejects.toThrow('No record')
  })

  it('upserts Intervals planned workouts by userId and externalId', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.plannedWorkout.upsert).mockResolvedValue({ id: 'pw-1' } as any)

    await persistIntervalsPlannedWorkoutImport(prisma, {
      userId: 'user-1',
      existingRecord: null,
      normalizedPlanned: {
        userId: 'user-1',
        externalId: 'i123',
        title: 'Endurance',
        date: new Date('2026-07-12')
      },
      sportSettings: {},
      seenAt: new Date('2026-07-12T12:00:00Z')
    })

    expect(prisma.plannedWorkout.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_externalId: { userId: 'user-1', externalId: 'i123' } }
      })
    )
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
  })
})

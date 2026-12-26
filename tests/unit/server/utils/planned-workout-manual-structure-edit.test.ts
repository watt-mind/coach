import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'
import {
  queueSyncOperation,
  syncPlannedWorkoutToIntervals
} from '../../../../server/utils/intervals-sync'
import { serializeCanonicalForIntervals } from '../../../../server/utils/canonical-workout-serializer'
import { hasActiveStructureGenerationRun } from '../../../../server/utils/structure-generation-run'
import {
  buildManualStructureEditStatusMessage,
  resolveManualEditZoneProfileSnapshot,
  resolvePreservedPlannedDurationSec,
  syncManualPlannedWorkoutStructureToIntervalsIfSynced
} from '../../../../server/utils/planned-workout-manual-structure-edit'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: {
      updateMany: vi.fn(),
      findUnique: vi.fn()
    },
    syncQueue: { count: vi.fn(), updateMany: vi.fn() }
  }
}))

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({}))
}))

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn()
  }
}))

vi.mock('../../../../server/utils/intervals-sync', () => ({
  queueSyncOperation: vi.fn(),
  syncPlannedWorkoutToIntervals: vi.fn()
}))

vi.mock('../../../../server/utils/canonical-workout-serializer', () => ({
  serializeCanonicalForIntervals: vi.fn()
}))

vi.mock('../../../../server/utils/structure-generation-run', () => ({
  hasActiveStructureGenerationRun: vi.fn()
}))

describe('planned-workout-manual-structure-edit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(serializeCanonicalForIntervals).mockReturnValue('workout text')
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ synced: true } as any)
    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 1 } as any)
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(null)
    vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(false)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      ftp: 250,
      lthr: 168,
      maxHr: 185,
      thresholdPace: 2.3,
      hrZones: [],
      powerZones: [],
      paceZones: []
    } as any)
  })

  describe('resolveManualEditZoneProfileSnapshot', () => {
    it('preserves existing snapshot by default', () => {
      const existing = { zoneProfileSnapshot: { thresholds: { ftp: 240 } } }
      const live = { ftp: 260 }

      const snapshot = resolveManualEditZoneProfileSnapshot({
        existingStructuredWorkout: existing,
        sportSettings: live
      })

      expect(snapshot).toEqual({ thresholds: { ftp: 240 } })
    })

    it('rebases to live settings when requested', () => {
      const snapshot = resolveManualEditZoneProfileSnapshot({
        existingStructuredWorkout: { zoneProfileSnapshot: { thresholds: { ftp: 240 } } },
        sportSettings: {
          ftp: 260,
          lthr: 170,
          maxHr: 190,
          thresholdPace: 2.4,
          powerZones: [{ min: 1, max: 2 }]
        },
        rebaseZones: true
      })

      expect(snapshot).toEqual(
        expect.objectContaining({
          power: expect.objectContaining({ unit: 'watts' })
        })
      )
      expect(snapshot).not.toEqual({ thresholds: { ftp: 240 } })
    })
  })

  describe('syncManualPlannedWorkoutStructureToIntervalsIfSynced', () => {
    const baseOptions = {
      userId: 'user-1',
      plannedWorkoutId: 'pw-1',
      updatedWorkout: {
        title: 'Tempo',
        description: 'Hard',
        type: 'Ride',
        structuredWorkout: { steps: [] },
        structureRevision: 1
      },
      canonical: { zoneProfileSnapshot: { thresholds: { ftp: 250 } }, steps: [] },
      sportSettings: { ftp: 250 },
      liveUserFtp: 250
    }

    it('skips sync for LOCAL_ONLY workouts', async () => {
      const result = await syncManualPlannedWorkoutStructureToIntervalsIfSynced({
        ...baseOptions,
        priorSyncStatus: 'LOCAL_ONLY'
      })

      expect(result).toEqual({ synced: false, sync_status: 'LOCAL_ONLY' })
      expect(syncPlannedWorkoutToIntervals).not.toHaveBeenCalled()
    })

    it.each([
      ['a published workout', '123', 0, 'UPDATE'],
      ['a workout that waits for its first publication', 'adhoc-1', 1, 'CREATE'],
      ['nothing for a workout that was never sent', 'adhoc-1', 0, null]
    ])('queues the new revision of a PENDING edit: %s', async (_case, externalId, waiting, op) => {
      vi.mocked(prisma.syncQueue.count).mockResolvedValue(waiting)

      const result = await syncManualPlannedWorkoutStructureToIntervalsIfSynced({
        ...baseOptions,
        updatedWorkout: { ...baseOptions.updatedWorkout, externalId, structureRevision: 3 },
        priorSyncStatus: 'PENDING'
      })

      expect(result).toEqual({ synced: false, sync_status: 'PENDING' })
      if (!op) {
        expect(queueSyncOperation).not.toHaveBeenCalled()
        return
      }
      expect(queueSyncOperation).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ entityId: 'pw-1', operation: op, structureRevision: 3 })
      )
      expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ status: 'PENDING', structureRevision: { lt: 3 } }),
        data: expect.objectContaining({ status: 'SUPERSEDED' })
      })
    })

    it('pushes update when workout is already SYNCED', async () => {
      const result = await syncManualPlannedWorkoutStructureToIntervalsIfSynced({
        ...baseOptions,
        priorSyncStatus: 'SYNCED'
      })

      expect(syncPlannedWorkoutToIntervals).toHaveBeenCalledWith(
        'UPDATE',
        expect.objectContaining({ workout_doc: 'workout text' }),
        'user-1'
      )
      expect(prisma.plannedWorkout.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'pw-1', structureRevision: 1, syncConflict: false }
        })
      )
      expect(result).toEqual({ synced: true, sync_status: 'SYNCED' })
    })

    it('returns PENDING when intervals sync fails', async () => {
      vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ synced: false } as any)

      const result = await syncManualPlannedWorkoutStructureToIntervalsIfSynced({
        ...baseOptions,
        priorSyncStatus: 'SYNCED'
      })

      expect(result).toEqual({ synced: false, sync_status: 'PENDING' })
      expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
    })
  })

  describe('an edit saved while an earlier one is publishing', () => {
    let row: any

    const revision = (n: number) => ({
      id: 'pw-1',
      title: `Edit ${n}`,
      type: 'Ride',
      structuredWorkout: { steps: [{ name: `edit-${n}` }] },
      structureRevision: n,
      syncStatus: 'PENDING',
      modifiedLocally: true,
      lastStructureEditSource: 'USER',
      syncConflict: false
    })

    const publishA = () =>
      syncManualPlannedWorkoutStructureToIntervalsIfSynced({
        userId: 'user-1',
        plannedWorkoutId: 'pw-1',
        priorSyncStatus: 'SYNCED',
        updatedWorkout: row,
        canonical: row.structuredWorkout,
        sportSettings: { ftp: 250 }
      })

    // B saves (and skips its own push, being PENDING) while A's push is in flight.
    const saveBDuringPush = (result: { synced: boolean }, overrides: object = {}) =>
      vi.mocked(syncPlannedWorkoutToIntervals).mockImplementationOnce(async () => {
        row = { ...revision(2), ...overrides }
        return result as any
      })

    beforeEach(() => {
      row = revision(1)
      vi.mocked(prisma.plannedWorkout.updateMany).mockImplementation((async ({
        where,
        data
      }: any) => {
        if (where.structureRevision !== row.structureRevision) return { count: 0 }
        row = { ...row, ...data }
        return { count: 1 }
      }) as any)
      vi.mocked(prisma.plannedWorkout.findUnique).mockImplementation((async () => row) as any)
    })

    it('publishes the newer edit after the superseded one completes', async () => {
      saveBDuringPush({ synced: true })

      await expect(publishA()).resolves.toEqual({ synced: true, sync_status: 'SYNCED' })

      const pushed = vi.mocked(syncPlannedWorkoutToIntervals).mock.calls.map((call) => call[1])
      expect(pushed.map((p: any) => p.structureRevision)).toEqual([1, 2])
      expect(row).toMatchObject({
        syncStatus: 'SYNCED',
        modifiedLocally: false,
        structuredWorkout: { steps: [{ name: 'edit-2' }] }
      })
    })

    it('keeps the newer edit pending and dirty when its push fails', async () => {
      vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ synced: false } as any)
      saveBDuringPush({ synced: true })

      await expect(publishA()).resolves.toEqual({ synced: false, sync_status: 'PENDING' })

      expect(syncPlannedWorkoutToIntervals).toHaveBeenCalledTimes(2)
      expect(row).toEqual(revision(2))
    })

    it('publishes the newer edit when the earlier push fails', async () => {
      saveBDuringPush({ synced: false })

      await expect(publishA()).resolves.toEqual({ synced: true, sync_status: 'SYNCED' })
      expect(syncPlannedWorkoutToIntervals).toHaveBeenCalledTimes(2)
    })

    it('does not mark or push a newer revision that was not a manual edit', async () => {
      saveBDuringPush({ synced: true }, { lastStructureEditSource: 'AI' })

      await expect(publishA()).resolves.toEqual({ synced: false, sync_status: 'PENDING' })

      expect(syncPlannedWorkoutToIntervals).toHaveBeenCalledTimes(1)
      expect(row).toEqual({ ...revision(2), lastStructureEditSource: 'AI' })
    })

    it('stops after three pushes while edits keep arriving', async () => {
      let n = 1
      vi.mocked(syncPlannedWorkoutToIntervals).mockImplementation(async () => {
        row = revision(++n)
        return { synced: true } as any
      })

      await expect(publishA()).resolves.toEqual({ synced: false, sync_status: 'PENDING' })

      expect(syncPlannedWorkoutToIntervals).toHaveBeenCalledTimes(3)
      expect(row).toEqual(revision(4))
    })
  })

  describe('buildManualStructureEditStatusMessage', () => {
    it('describes successful intervals sync', () => {
      expect(
        buildManualStructureEditStatusMessage({
          sync_status: 'SYNCED',
          intervals_synced: true
        })
      ).toContain('Intervals.icu')
    })
  })

  describe('resolvePreservedPlannedDurationSec', () => {
    const refs = { ftp: 250, lthr: 170, maxHr: 190, thresholdPace: 3.33 }
    const fallbackOrder: Array<'power' | 'heartRate' | 'pace' | 'rpe'> = [
      'power',
      'heartRate',
      'pace',
      'rpe'
    ]

    it('returns null when steps have known durations so durationSec is recomputed', () => {
      expect(
        resolvePreservedPlannedDurationSec({
          canonical: {
            steps: [
              { type: 'Warmup', durationSeconds: 600 },
              { type: 'Active', durationSeconds: 1200 }
            ]
          },
          existingDurationSec: 3600,
          refs,
          fallbackOrder,
          workoutType: 'Ride'
        })
      ).toBeNull()
    })

    it.each([
      ['Walk', { distance: 3000, pace: { value: 10, units: '/km' } }],
      ['Hike', { distance: 3000, pace: { value: 20, units: '/km' } }],
      ['Swim', { reps: 10, distance: 100, targetSplit: '1:40/100m', restSeconds: 20 }],
      ['Swim', { reps: 10, distance: 100, sendoffSeconds: 120 }]
    ])('recomputes a %s from the paces of its distances', (workoutType, step) => {
      const options = { existingDurationSec: 3600, refs, fallbackOrder, workoutType }
      expect(
        resolvePreservedPlannedDurationSec({
          canonical: { steps: [{ type: 'Active', ...step }] },
          ...options
        })
      ).toBeNull()
      expect(
        resolvePreservedPlannedDurationSec({
          canonical: { steps: [{ type: 'Active', distance: 3000 }] },
          ...options
        })
      ).toBe(3600)
    })

    it('preserves existing duration when steps lack known lengths or for strength structures', () => {
      expect(
        resolvePreservedPlannedDurationSec({
          canonical: { steps: [{ type: 'Active', name: '4x5m' }] },
          existingDurationSec: 3600,
          refs,
          fallbackOrder,
          workoutType: 'Ride'
        })
      ).toBe(3600)

      expect(
        resolvePreservedPlannedDurationSec({
          canonical: { exercises: [{ name: 'Squat' }] },
          existingDurationSec: 1800,
          isStrengthStructure: true,
          refs,
          fallbackOrder,
          workoutType: 'WeightTraining'
        })
      ).toBe(1800)
    })

    it('honors an explicit positive providedDurationSec', () => {
      expect(
        resolvePreservedPlannedDurationSec({
          canonical: { steps: [{ type: 'Active', durationSeconds: 1200 }] },
          existingDurationSec: 3600,
          providedDurationSec: 2700.4,
          refs,
          fallbackOrder,
          workoutType: 'Ride'
        })
      ).toBe(2700)
    })
  })
})

import { isWriteRefusal } from '../../../../server/utils/ai-tools/write-refusal'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { publishPlannedWorkoutToIntervals } from '../../../../server/utils/planned-workout-intervals-publish'
import { formatSettingsStalenessPublishWarning } from '../../../../server/utils/planned-workout-publish-guards'
import { prisma } from '../../../../server/utils/db'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'
import { plannedWorkoutPublishRepository } from '../../../../server/utils/repositories/plannedWorkoutPublishRepository'
import { plannedWorkoutRepository } from '../../../../server/utils/repositories/plannedWorkoutRepository'
import {
  createIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout
} from '../../../../server/utils/intervals'
import { serializeCanonicalForIntervals } from '../../../../server/utils/canonical-workout-serializer'
import { removeReplacedPlannedWorkoutsFromIntervals } from '../../../../server/utils/intervals-sync'
import { requeuePendingPublication } from '../../../../server/utils/planned-workout-manual-structure-edit'
import { hasActiveStructureGenerationRun } from '../../../../server/utils/structure-generation-run'
import { buildIntervalsSyncPayload } from '../../../../server/utils/planned-workout-sync-payload'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 }))
    },
    integration: {
      findFirst: vi.fn()
    }
  }
}))

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn()
  }
}))

vi.mock('../../../../server/utils/repositories/plannedWorkoutPublishRepository', () => ({
  plannedWorkoutPublishRepository: {
    getByProvider: vi.fn(),
    markUpdated: vi.fn(async () => ({ count: 1 })),
    upsert: vi.fn()
  }
}))

vi.mock('../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    update: vi.fn()
  }
}))

vi.mock('../../../../server/utils/intervals', () => ({
  createIntervalsPlannedWorkout: vi.fn(),
  updateIntervalsPlannedWorkout: vi.fn(),
  cleanIntervalsDescription: vi.fn((value: string) => value),
  isIntervalsEventId: vi.fn((value: string | null | undefined) =>
    Boolean(value && /^\d+$/.test(value))
  ),
  normalizeIntervalsSportType: vi.fn((value: string | null | undefined) => value || 'Ride')
}))

vi.mock('../../../../server/utils/canonical-workout-serializer', () => ({
  serializeCanonicalForIntervals: vi.fn()
}))

vi.mock('../../../../server/utils/structure-generation-run', () => ({
  hasActiveStructureGenerationRun: vi.fn()
}))

vi.mock('../../../../server/utils/intervals-sync', () => ({
  removeReplacedPlannedWorkoutsFromIntervals: vi.fn(),
  linkCreatedEvent: vi.fn((where: any, externalId: string) =>
    prisma.plannedWorkout.update({ where, data: { externalId } })
  )
}))

vi.mock('../../../../server/utils/planned-workout-manual-structure-edit', () => ({
  requeuePendingPublication: vi.fn()
}))

describe('planned-workout-intervals-publish', () => {
  const userId = 'user-1'
  const workoutId = 'pw-1'

  const baseWorkout = {
    id: workoutId,
    userId,
    title: 'Threshold',
    description: 'Hard session',
    type: 'Ride',
    date: new Date('2026-02-20T00:00:00Z'),
    startTime: '08:00',
    durationSec: 3600,
    tss: 80,
    managedBy: null,
    externalId: null,
    syncConflict: false,
    structuredWorkout: {
      source: 'AI_GENERATION',
      steps: [{ type: 'Active', name: 'Main set', duration: 1800 }]
    },
    lastGenerationSettingsSnapshot: null,
    createdFromSettingsSnapshot: null,
    user: { ftp: 250 }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(false)
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(baseWorkout as any)
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'int-1' } as any)
    vi.mocked(plannedWorkoutPublishRepository.getByProvider).mockResolvedValue(null)
    vi.mocked(serializeCanonicalForIntervals).mockReturnValue('workout doc')
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: 12345 } as any)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValue(baseWorkout as any)
    vi.mocked(plannedWorkoutPublishRepository.upsert).mockResolvedValue({} as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      ftp: 260,
      lthr: 170,
      maxHr: 190,
      thresholdPace: 2.4,
      hrZones: [],
      powerZones: [],
      paceZones: []
    } as any)
  })

  it('blocks publish when sync conflict is active', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      ...baseWorkout,
      syncConflict: true
    } as any)

    const result = await publishPlannedWorkoutToIntervals(userId, workoutId)

    expect(result).toEqual(
      expect.objectContaining({
        success: false,
        code: 'sync_conflict'
      })
    )
    expect(isWriteRefusal(result)).toBe(true)
    expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
  })

  it('reads the workout under the lock and refuses while another request publishes', async () => {
    const lock = await import('../../../../server/utils/planned-workout-publish-lock')
    const locked = vi
      .spyOn(lock, 'withPlannedWorkoutPublishLock')
      .mockRejectedValueOnce(new lock.PublishLockBusyError())

    await expect(publishPlannedWorkoutToIntervals(userId, workoutId)).resolves.toMatchObject({
      success: false,
      code: 'publish_in_progress'
    })
    expect(prisma.plannedWorkout.findUnique).not.toHaveBeenCalled()
    locked.mockRestore()
  })

  it('blocks publish while structure generation is in flight', async () => {
    vi.mocked(hasActiveStructureGenerationRun).mockResolvedValue(true)

    const result = await publishPlannedWorkoutToIntervals(userId, workoutId)

    expect(result).toEqual(
      expect.objectContaining({
        success: false,
        code: 'generation_in_flight'
      })
    )
  })

  it('publishes a local workout and warns when settings are stale', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique)
      .mockResolvedValueOnce({
        ...baseWorkout,
        lastGenerationSettingsSnapshot: {
          thresholds: { ftp: 240 },
          zones: { power: [], heartRate: [], pace: [] }
        }
      } as any)
      .mockResolvedValueOnce({ ...baseWorkout, syncStatus: 'SYNCED', externalId: '12345' } as any)

    const result = await publishPlannedWorkoutToIntervals(userId, workoutId)

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.action).toBe('created')
      expect(result.warnings?.settings_staleness?.stale).toBe(true)
      expect(result.message).toContain('FTP')
    }
    expect(createIntervalsPlannedWorkout).toHaveBeenCalled()
  })

  it.each([
    [0, 0],
    [null, 3600]
  ])('sends a duration of %s as %s', async (durationSec, sent) => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      ...baseWorkout,
      durationSec
    } as any)

    await publishPlannedWorkoutToIntervals(userId, workoutId)

    expect(vi.mocked(createIntervalsPlannedWorkout).mock.calls[0]![1].durationSec).toBe(sent)
  })

  it('sends the planned distance, when publishing now and from the queue', async () => {
    const run = { ...baseWorkout, distanceMeters: 10000, tss: 0 }
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(run as any)

    await publishPlannedWorkoutToIntervals(userId, workoutId)
    const queued = await buildIntervalsSyncPayload(userId, { ...run, structuredWorkout: null })

    for (const payload of [vi.mocked(createIntervalsPlannedWorkout).mock.calls[0]![1], queued]) {
      expect(payload).toMatchObject({ distanceMeters: 10000, tss: 0 })
    }
  })

  it('recreates on intervals when update returns 404', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      ...baseWorkout,
      externalId: '99999'
    } as any)
    vi.mocked(plannedWorkoutPublishRepository.getByProvider).mockResolvedValue({
      externalId: '99999'
    } as any)
    vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(new Error('404 Event not found'))
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: 54321 } as any)

    const result = await publishPlannedWorkoutToIntervals(userId, workoutId)

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.action).toBe('recreated')
    }
    expect(createIntervalsPlannedWorkout).toHaveBeenCalled()
    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id: workoutId, userId },
      data: { externalId: '54321' }
    })
  })

  it.each([
    ['created', baseWorkout.externalId],
    ['recreated', '99999']
  ])('takes a %s event back when the workout is deleted meanwhile', async (_action, externalId) => {
    vi.mocked(prisma.plannedWorkout.findUnique)
      .mockReset()
      .mockResolvedValueOnce({ ...baseWorkout, externalId } as any)
      .mockResolvedValue(null)
    vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(new Error('404 Event not found'))
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: 54321 } as any)
    vi.mocked(prisma.plannedWorkout.update).mockRejectedValueOnce(new Error('gone'))

    await expect(publishPlannedWorkoutToIntervals(userId, workoutId)).resolves.toMatchObject({
      success: false,
      code: 'not_found'
    })
    expect(removeReplacedPlannedWorkoutsFromIntervals).toHaveBeenCalledWith(userId, [
      { id: workoutId, externalId: '54321' }
    ])
  })

  describe('when the structure is edited while it is being sent', () => {
    const saved = {
      externalId: null as string | null,
      structureRevision: 1,
      syncStatus: 'LOCAL_ONLY'
    }
    const editDuringRequest = () => {
      saved.structureRevision++
    }

    beforeEach(() => {
      Object.assign(saved, { externalId: null, structureRevision: 1, syncStatus: 'LOCAL_ONLY' })
      vi.mocked(prisma.plannedWorkout.findUnique).mockImplementation((async () => ({
        ...baseWorkout,
        ...saved,
        title: `Revision ${saved.structureRevision}`
      })) as any)
      vi.mocked(prisma.plannedWorkout.update).mockImplementation((async ({ data }: any) => {
        saved.externalId = data.externalId
      }) as any)
      vi.mocked(prisma.plannedWorkout.updateMany).mockImplementation((async ({
        where,
        data
      }: any) => {
        const matches =
          (where.structureRevision ?? saved.structureRevision) === saved.structureRevision &&
          (where.syncStatus ?? saved.syncStatus) === saved.syncStatus
        if (matches) saved.syncStatus = data.syncStatus
        return { count: matches ? 1 : 0 }
      }) as any)
      vi.mocked(createIntervalsPlannedWorkout).mockImplementation(async () => {
        editDuringRequest()
        return { id: 12345 } as any
      })
    })

    it('sends the newer one before it reports success', async () => {
      vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValue({} as any)

      const result = await publishPlannedWorkoutToIntervals(userId, workoutId)

      expect(result).toMatchObject({ success: true, action: 'created' })
      expect(createIntervalsPlannedWorkout).toHaveBeenCalledTimes(1)
      const [, eventId, sent] = vi.mocked(updateIntervalsPlannedWorkout).mock.lastCall!
      expect(eventId).toBe('12345')
      expect(sent.title).toBe('Revision 2')
      expect(saved.syncStatus).toBe('SYNCED')
      expect(requeuePendingPublication).not.toHaveBeenCalled()
    })

    it('queues the newer one and reports no success when it cannot be sent', async () => {
      vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(new Error('offline'))

      const result = await publishPlannedWorkoutToIntervals(userId, workoutId)

      expect(isWriteRefusal(result)).toBe(false)
      expect(result).toMatchObject({ success: false, code: 'publish_failed' })
      expect(saved).toMatchObject({ externalId: '12345', syncStatus: 'PENDING' })
      expect(requeuePendingPublication).toHaveBeenCalledWith(
        userId,
        workoutId,
        expect.objectContaining({ externalId: '12345', structureRevision: 2 })
      )
    })

    it('stops after three attempts', async () => {
      vi.mocked(updateIntervalsPlannedWorkout).mockImplementation((async () =>
        editDuringRequest()) as any)

      expect(await publishPlannedWorkoutToIntervals(userId, workoutId)).toMatchObject({
        success: false,
        code: 'publish_in_progress'
      })
      expect(updateIntervalsPlannedWorkout).toHaveBeenCalledTimes(2)
      expect(requeuePendingPublication).toHaveBeenCalledTimes(1)
    })
  })

  it('formats staleness warnings for chat and HTTP responses', () => {
    expect(
      formatSettingsStalenessPublishWarning({
        stale: true,
        reasons: ['ftp_changed', 'zones_changed'],
        snapshotProfileId: 'a',
        liveProfileId: 'b'
      })
    ).toContain('FTP')
  })
})

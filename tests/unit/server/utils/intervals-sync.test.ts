import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import {
  createIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout,
  deleteIntervalsPlannedWorkout,
  createIntervalsEvent,
  updateIntervalsEvent,
  deleteIntervalsEvent
} from '../../../../server/utils/intervals'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findFirst: vi.fn()
    },
    plannedWorkout: {
      count: vi.fn(async () => 1),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    },
    syncQueue: {
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 })
    },
    event: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    },
    plannedWorkoutPublishTarget: { updateMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma))
  }
}))

vi.mock('../../../../server/utils/intervals', () => ({
  createIntervalsPlannedWorkout: vi.fn(),
  updateIntervalsPlannedWorkout: vi.fn(),
  deleteIntervalsPlannedWorkout: vi.fn(),
  updateIntervalsEvent: vi.fn(),
  createIntervalsEvent: vi.fn(),
  deleteIntervalsEvent: vi.fn(),
  cleanIntervalsDescription: vi.fn((value: string) => value),
  isIntervalsEventId: vi.fn((value: string | null | undefined) => /^\d+$/.test(value || ''))
}))

vi.mock('../../../../server/utils/repositories/plannedWorkoutPublishRepository', () => ({
  plannedWorkoutPublishRepository: {
    markUpdated: vi.fn().mockResolvedValue({ count: 0 }),
    upsert: vi.fn().mockResolvedValue(undefined)
  }
}))

const storedWorkout = (fields: object = {}) =>
  ({
    id: 'pw-1',
    externalId: 'local-1',
    structureRevision: 0,
    date: new Date('2026-03-12T00:00:00.000Z'),
    startTime: null,
    title: 'Tempo Ride',
    description: null,
    type: 'Ride',
    ...fields
  }) as any

describe('intervals-sync helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(deleteIntervalsPlannedWorkout).mockReset()
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({
      id: 'integration-1',
      provider: 'intervals'
    } as any)
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(storedWorkout())
    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 1 })
  })

  it('retries with the workout as it is now (CW-1222)', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(
      storedWorkout({ externalId: '12345', startTime: '10:00', title: 'New' })
    )
    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValue({ id: 12345 } as any)

    await processSyncQueueItem({
      id: 'queue-old',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'pw-1',
      operation: 'UPDATE',
      payload: { id: 'pw-1', externalId: '12345', startTime: '09:00', title: 'Old' },
      attempts: 0
    })

    expect(updateIntervalsPlannedWorkout).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      '12345',
      expect.objectContaining({ startTime: '10:00', title: 'New' })
    )
  })

  it('does not create a second event when a later edit has published the workout', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(
      storedWorkout({ externalId: '12345' })
    )
    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValue({ id: 12345 } as any)

    await processSyncQueueItem({
      id: 'queue-old',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'pw-1',
      operation: 'CREATE',
      payload: { id: 'pw-1', externalId: 'local-1' },
      attempts: 0
    })

    expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect(updateIntervalsPlannedWorkout).toHaveBeenCalledTimes(1)
  })

  it('updates the event that only the publish target names', async () => {
    const { processSyncQueueItem, syncPlannedWorkoutToIntervals } =
      await import('../../../../server/utils/intervals-sync')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(
      storedWorkout({
        externalId: 'ai-gen-1',
        managedBy: 'COACH_WATTS',
        publishTargets: [{ externalId: '456', createdByCoachWatts: true }]
      })
    )
    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValue({ id: 456 } as any)

    vi.mocked(prisma.plannedWorkout.count).mockResolvedValueOnce(0)
    await processSyncQueueItem({
      id: 'queue-old',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'pw-1',
      operation: 'CREATE',
      payload: { id: 'pw-1', externalId: 'ai-gen-1' },
      attempts: 0
    })
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValueOnce(0)
    await syncPlannedWorkoutToIntervals('CREATE', { id: 'pw-1' }, 'user-1')

    expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect(vi.mocked(updateIntervalsPlannedWorkout).mock.calls.map((call) => call[1])).toEqual([
      '456',
      '456'
    ])
    expect(prisma.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: { id: 'pw-1' },
      data: { externalId: '456' }
    })
  })

  it('removes only published replaced workouts and queues a failed removal', async () => {
    const { removeReplacedPlannedWorkoutsFromIntervals } =
      await import('../../../../server/utils/intervals-sync')
    vi.mocked(deleteIntervalsPlannedWorkout).mockRejectedValue(new Error('down'))
    vi.mocked(prisma.syncQueue.create).mockRejectedValueOnce(new Error('queue down'))

    await expect(
      removeReplacedPlannedWorkoutsFromIntervals('user-1', [
        { id: 'local', externalId: 'ai_gen_1' },
        { id: 'a', externalId: '101' },
        { id: 'b', externalId: '102' }
      ])
    ).resolves.toBeUndefined()

    expect(vi.mocked(deleteIntervalsPlannedWorkout).mock.calls.map((c) => c[1])).toEqual([
      '101',
      '102'
    ])
    expect(prisma.syncQueue.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ entityId: 'b', operation: 'DELETE' })
    })
  })

  it('takes back an event whose workout was replaced while it was published', async () => {
    const { autoUploadPlannedWorkoutToIntervalsIfEnabled } =
      await import('../../../../server/utils/intervals-sync')
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 555 } as any)
    vi.mocked(prisma.plannedWorkout.update).mockRejectedValueOnce(
      Object.assign(new Error('Record to update not found'), { code: 'P2025' })
    )

    await expect(
      autoUploadPlannedWorkoutToIntervalsIfEnabled({
        id: 'gone',
        userId: 'user-1',
        externalId: 'ai_gen_1',
        date: new Date('2026-03-16'),
        title: 'Ride'
      } as any)
    ).resolves.toMatchObject({ attempted: true })

    expect(vi.mocked(deleteIntervalsPlannedWorkout).mock.calls.map((c) => c[1])).toEqual(['555'])
  })

  it.each(['ai-gen-1', '12345'])(
    'takes back the event of a workout (%s) deleted while it was published',
    async (externalId) => {
      const { syncPlannedWorkoutToIntervals } =
        await import('../../../../server/utils/intervals-sync')
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(storedWorkout({ externalId }))
      vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValueOnce(
        new Error('Intervals API error: 404 {"status":404,"error":"Event not found"}')
      )
      vi.mocked(createIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 556 } as any)
      vi.mocked(prisma.plannedWorkout.update).mockRejectedValueOnce(
        Object.assign(new Error('Record to update not found'), { code: 'P2025' })
      )

      await expect(
        syncPlannedWorkoutToIntervals(
          externalId === '12345' ? 'UPDATE' : 'CREATE',
          { id: 'pw-1', externalId },
          'user-1'
        )
      ).resolves.toMatchObject({ synced: false })
      expect(vi.mocked(deleteIntervalsPlannedWorkout).mock.calls.map((c) => c[1])).toEqual(['556'])
      expect(prisma.syncQueue.create).not.toHaveBeenCalled()
      vi.mocked(updateIntervalsPlannedWorkout).mockReset()
    }
  )

  it('removes published events also when planned workouts are not synchronized', async () => {
    const { removeReplacedPlannedWorkoutsFromIntervals } =
      await import('../../../../server/utils/intervals-sync')
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({
      id: 'integration-1',
      settings: { importPlannedWorkouts: false }
    } as any)
    vi.mocked(deleteIntervalsPlannedWorkout).mockReset().mockResolvedValue(undefined)

    await removeReplacedPlannedWorkoutsFromIntervals('user-1', [{ id: 'a', externalId: '101' }])

    expect(vi.mocked(deleteIntervalsPlannedWorkout).mock.calls.map((c) => c[1])).toEqual(['101'])
  })

  describe('while planned workouts are not synchronized', () => {
    beforeEach(() => {
      vi.mocked(prisma.integration.findFirst).mockResolvedValue({
        id: 'integration-1',
        settings: { importPlannedWorkouts: false }
      } as any)
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(
        storedWorkout({ externalId: '12345' })
      )
    })

    it.each(['CREATE', 'UPDATE'])('leaves a queued %s waiting with its attempts', async (op) => {
      const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
      const item = { id: 'q', status: 'PROCESSING', attempts: 1, lastAttempt: new Date() }
      const change = { entityType: 'planned_workout', entityId: 'pw-1', operation: op }
      await expect(
        processSyncQueueItem({ ...item, ...change, userId: 'user-1', payload: {} })
      ).resolves.toBe(false)
      expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
      expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
      expect(vi.mocked(prisma.syncQueue.updateMany).mock.calls).toEqual([
        [{ where: item, data: { status: 'PENDING' } }]
      ])
    })

    it('sends no update right away either', async () => {
      const { syncPlannedWorkoutToIntervals } =
        await import('../../../../server/utils/intervals-sync')
      const update = storedWorkout({ externalId: '12345' })
      await expect(
        syncPlannedWorkoutToIntervals('UPDATE', update, 'user-1')
      ).resolves.toMatchObject({ success: true, synced: false })
      expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
      expect(prisma.syncQueue.create).not.toHaveBeenCalled()
    })
  })

  it('tries a publication again when the workout could not be marked', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce(
      storedWorkout({ externalId: '12345' })
    )
    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 12345 } as any)
    vi.mocked(prisma.plannedWorkout.updateMany).mockRejectedValueOnce(new Error('connection lost'))
    const change = { entityType: 'planned_workout', entityId: 'pw-1', operation: 'UPDATE' }
    await expect(
      processSyncQueueItem({ id: 'q', attempts: 0, ...change, userId: 'user-1', payload: {} })
    ).resolves.toBe(false)
    expect(
      vi.mocked(prisma.syncQueue.updateMany).mock.calls.map(([{ data }]) => data.status)
    ).toEqual(['PENDING'])
  })

  it('records an event as published only when it created the event', async () => {
    const { syncPlannedWorkoutToIntervals } =
      await import('../../../../server/utils/intervals-sync')
    const { plannedWorkoutPublishRepository } =
      await import('../../../../server/utils/repositories/plannedWorkoutPublishRepository')
    const { markUpdated } = vi.mocked(plannedWorkoutPublishRepository)
    markUpdated.mockClear()
    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 12345 } as any)
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 678 } as any)

    const update = storedWorkout({ externalId: '12345' })
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce(update)
    const updated = await syncPlannedWorkoutToIntervals('UPDATE', update, 'user-1')
    expect(updated.synced).toBe(true)
    expect(markUpdated).toHaveBeenCalledWith('pw-1', 'intervals', '12345')
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()

    await syncPlannedWorkoutToIntervals('CREATE', { id: 'pw-1', externalId: 'ai-1' }, 'user-1')
    // The ID and who created the event are saved in one write.
    expect(prisma.plannedWorkout.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'pw-1' },
      data: {
        externalId: '678',
        syncError: null,
        publishTargets: expect.objectContaining({
          upsert: expect.objectContaining({
            create: expect.objectContaining({ externalId: '678', createdByCoachWatts: true })
          })
        })
      }
    })
  })

  describe('with two requests for one workout', () => {
    let row: any
    const waiting: (() => void)[] = []
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    // One request at a time, in the order of arrival, like the lock in Redis.
    let previous: Promise<unknown> = Promise.resolve()

    beforeEach(async () => {
      const lock = await import('../../../../server/utils/planned-workout-publish-lock')
      vi.spyOn(lock, 'withPlannedWorkoutPublishLock').mockImplementation(((
        _id: string,
        run: () => Promise<unknown>
      ) => {
        const result = previous.then(run)
        previous = result.catch(() => {})
        return result
      }) as typeof lock.withPlannedWorkoutPublishLock)
      waiting.length = 0
      vi.mocked(prisma.plannedWorkout.findUnique).mockImplementation((async () => ({
        ...row
      })) as any)
      vi.mocked(prisma.plannedWorkout.update).mockImplementation((async ({ data }: any) => {
        row = { ...row, externalId: data.externalId }
        return row
      }) as any)
    })

    afterEach(() => {
      vi.restoreAllMocks()
      vi.mocked(prisma.plannedWorkout.update).mockReset()
    })

    it('leaves the event on the day that was saved last', async () => {
      const { syncPlannedWorkoutToIntervals } =
        await import('../../../../server/utils/intervals-sync')
      const day = (n: number) => new Date(Date.UTC(2027, 0, n))
      const sent: Date[] = []
      vi.mocked(updateIntervalsPlannedWorkout).mockImplementation(async (_i, _id, data) => {
        await new Promise<void>((resolve) => waiting.push(resolve))
        sent.push(data.date)
        return { id: 12345 } as any
      })

      row = storedWorkout({ externalId: '12345', date: day(6) })
      const wednesday = syncPlannedWorkoutToIntervals('UPDATE', { ...row }, 'user-1')
      // An older request that only gets its turn after the newer one was saved.
      const tuesday = syncPlannedWorkoutToIntervals('UPDATE', { ...row, date: day(5) }, 'user-1')
      await settle()
      expect(waiting).toHaveLength(1)
      waiting[0]!()
      await wednesday
      await settle()
      waiting[1]!()
      await tuesday

      expect(sent).toEqual([day(6), day(6)])
    })

    it('creates one event for two first publications', async () => {
      const { syncPlannedWorkoutToIntervals } =
        await import('../../../../server/utils/intervals-sync')
      row = storedWorkout()
      vi.mocked(createIntervalsPlannedWorkout).mockClear()
      vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: 777 } as any)
      vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValue({ id: 777 } as any)

      const publish = () => syncPlannedWorkoutToIntervals('CREATE', { ...row }, 'user-1')
      const results = await Promise.all([publish(), publish()])

      expect(results.map((r) => r.synced)).toEqual([true, true])
      expect(createIntervalsPlannedWorkout).toHaveBeenCalledTimes(1)
      expect(row.externalId).toBe('777')
    })
  })

  it('puts a queued item back unchanged while the workout is being published', async () => {
    const lock = await import('../../../../server/utils/planned-workout-publish-lock')
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.spyOn(lock, 'withPlannedWorkoutPublishLock').mockRejectedValueOnce(
      new lock.PublishLockBusyError()
    )
    const lastAttempt = new Date()

    await expect(
      processSyncQueueItem({
        id: 'queue-busy',
        entityType: 'planned_workout',
        entityId: 'pw-1',
        operation: 'UPDATE',
        status: 'PROCESSING',
        attempts: 1,
        lastAttempt
      })
    ).resolves.toBe(false)
    expect(prisma.syncQueue.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'queue-busy', status: 'PROCESSING', attempts: 1, lastAttempt },
      data: { status: 'PENDING' }
    })
  })

  it('takes back an updated event whose workout was deleted meanwhile', async () => {
    const { syncPlannedWorkoutToIntervals } =
      await import('../../../../server/utils/intervals-sync')
    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 12345 } as any)
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValueOnce(0)
    vi.mocked(deleteIntervalsPlannedWorkout).mockClear()

    const update = storedWorkout({ externalId: '12345' })
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce(update)
    const result = await syncPlannedWorkoutToIntervals('UPDATE', update, 'user-1')

    expect(result.synced).toBe(false)
    expect(vi.mocked(deleteIntervalsPlannedWorkout).mock.calls.map((c) => c[1])).toEqual(['12345'])
  })

  it('does not publish a queued workout that was deleted', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(null)

    await processSyncQueueItem({
      id: 'queue-gone',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'gone',
      operation: 'UPDATE',
      payload: { id: 'gone', externalId: '12345' },
      attempts: 0
    })

    expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'SUPERSEDED' }) })
    )
  })

  it('takes back a queued event whose workout is deleted while it is published', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 557 } as any)
    vi.mocked(prisma.plannedWorkout.update).mockRejectedValueOnce(
      Object.assign(new Error('Record to update not found'), { code: 'P2025' })
    )

    await processSyncQueueItem({
      id: 'queue-race',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'pw-1',
      operation: 'CREATE',
      payload: { id: 'pw-1', externalId: 'local-1', date: '2026-03-12T00:00:00.000Z' },
      attempts: 0
    })

    expect(vi.mocked(deleteIntervalsPlannedWorkout).mock.calls.map((c) => c[1])).toEqual(['557'])
  })

  it('queues the removal when a queued event cannot be taken back', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValueOnce({ id: 558 } as any)
    vi.mocked(deleteIntervalsPlannedWorkout).mockRejectedValueOnce(new Error('503'))
    vi.mocked(prisma.integration.findFirst).mockResolvedValueOnce({ userId: 'user-1' } as any)
    vi.mocked(prisma.plannedWorkout.update).mockRejectedValueOnce(
      Object.assign(new Error('Record to update not found'), { code: 'P2025' })
    )

    await processSyncQueueItem({
      id: 'queue-race-2',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'pw-1',
      operation: 'CREATE',
      payload: { id: 'pw-1', externalId: 'local-1', date: '2026-03-12T00:00:00.000Z' },
      attempts: 0
    })

    expect(prisma.syncQueue.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        entityId: 'pw-1',
        operation: 'DELETE',
        payload: { id: 'pw-1', externalId: '558' }
      })
    })
  })

  it('recreates the workout when an Intervals update returns 404', async () => {
    const { syncPlannedWorkoutToIntervals } =
      await import('../../../../server/utils/intervals-sync')

    vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(
      new Error('Intervals API error: 404 {"status":404,"error":"Event not found"}')
    )
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: '98765' } as any)

    const workout = storedWorkout({ id: 'planned-1', externalId: '12345' })
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(workout)
    const result = await syncPlannedWorkoutToIntervals('UPDATE', workout, 'user-1')

    expect(createIntervalsPlannedWorkout).toHaveBeenCalled()
    // The ID and who created the event are saved in one write.
    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id: 'planned-1' },
      data: {
        externalId: '98765',
        syncError: null,
        publishTargets: expect.objectContaining({
          upsert: expect.objectContaining({
            update: expect.objectContaining({ externalId: '98765', createdByCoachWatts: true })
          })
        })
      }
    })
    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        synced: true,
        result: { id: '98765' }
      })
    )
  })

  it('publishes a queued workout with a real date', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')

    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: '24680' } as any)

    const result = await processSyncQueueItem({
      id: 'queue-1',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'planned-1',
      operation: 'CREATE',
      payload: {
        id: 'planned-1',
        externalId: 'local-1',
        date: '2026-03-12T00:00:00.000Z',
        title: 'Tempo Ride',
        type: 'Ride'
      },
      attempts: 0
    })

    expect(result).toBe(true)
    expect(createIntervalsPlannedWorkout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        date: expect.any(Date),
        title: 'Tempo Ride'
      })
    )
    expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'PENDING', lastAttempt: null, attempts: 0, id: 'queue-1' },
        data: expect.objectContaining({
          status: 'COMPLETED'
        })
      })
    )
  })

  it('uploads a queued first copy on the date the workout has now', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    const date = new Date('2026-07-21T00:00:00.000Z')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(
      storedWorkout({ structureRevision: 1, title: 'One', date })
    )
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: 101 } as any)

    await processSyncQueueItem({
      id: 'queue-1',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'w1',
      operation: 'CREATE',
      structureRevision: 1,
      attempts: 0,
      payload: { id: 'w1', title: 'One', date: '2026-07-14T00:00:00.000Z' }
    })

    expect(createIntervalsPlannedWorkout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: 'One', date })
    )
  })

  it('supersedes stale sync queue items when structure revision advanced', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')

    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      structureRevision: 4
    } as any)

    const result = await processSyncQueueItem({
      id: 'queue-stale',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'planned-1',
      operation: 'UPDATE',
      structureRevision: 3,
      payload: {
        id: 'planned-1',
        externalId: '12345',
        date: '2026-03-12T00:00:00.000Z',
        title: 'Tempo Ride',
        type: 'Ride',
        workout_doc: '- 10m 70%'
      },
      attempts: 0
    })

    expect(result).toBe(true)
    expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', lastAttempt: null, attempts: 0, id: 'queue-stale' },
      data: expect.objectContaining({ status: 'SUPERSEDED' })
    })
    expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    ['publishes the saved version', 0],
    ['leaves it to the newer publication', 1]
  ])('of a first publication that an edit overtook, it %s', async (_name, newer) => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(createIntervalsPlannedWorkout).mockClear()
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue({ id: 101 } as any)
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(
      storedWorkout({ externalId: 'ai_gen_1', structureRevision: 5, title: 'Edited' })
    )
    ;(prisma.syncQueue as any).count = vi.fn(async () => newer)

    const result = await processSyncQueueItem({
      id: 'queue-1',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'w1',
      operation: 'CREATE',
      structureRevision: 4,
      attempts: 0,
      payload: { id: 'w1', title: 'Old' }
    })

    expect(result).toBe(true)
    expect(vi.mocked(createIntervalsPlannedWorkout).mock.calls.map((call) => call[1])).toEqual(
      newer ? [] : [expect.objectContaining({ title: 'Edited' })]
    )
    // An update of a workout without an event publishes nothing, so it cannot stand in for this one
    expect(prisma.syncQueue.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ operation: 'CREATE' })
    })
  })

  it('processes DELETE after the local workout is gone, regardless of old structure revision', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(null)

    const result = await processSyncQueueItem({
      id: 'queue-delete',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'deleted-workout',
      operation: 'DELETE',
      structureRevision: 3,
      payload: { externalId: '12345', structureRevision: 3 },
      attempts: 0
    })

    expect(result).toBe(true)
    expect(deleteIntervalsPlannedWorkout).toHaveBeenCalledWith(expect.anything(), '12345')
    expect(prisma.plannedWorkout.findUnique).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
    expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', lastAttempt: null, attempts: 0, id: 'queue-delete' },
      data: expect.objectContaining({ status: 'COMPLETED', attempts: 1 })
    })
  })

  it('completes queued DELETE idempotently when the provider already removed the event', async () => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    vi.mocked(deleteIntervalsPlannedWorkout).mockRejectedValue(
      new Error('Intervals API error: 404 {"status":404,"error":"Event not found"}')
    )

    const result = await processSyncQueueItem({
      id: 'queue-deleted-remote',
      userId: 'user-1',
      entityType: 'planned_workout',
      entityId: 'deleted-workout',
      operation: 'DELETE',
      structureRevision: null,
      payload: { externalId: '12345' },
      attempts: 1
    })

    expect(result).toBe(true)
    expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', lastAttempt: null, attempts: 1, id: 'queue-deleted-remote' },
      data: expect.objectContaining({ status: 'COMPLETED', attempts: 2 })
    })
    expect(prisma.plannedWorkout.findUnique).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
  })

  it.each([0, 2])(
    'records DELETE failure at attempt %s without touching the local workout',
    async (attempts) => {
      const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
      vi.mocked(deleteIntervalsPlannedWorkout).mockRejectedValue(new Error('Provider unavailable'))

      const result = await processSyncQueueItem({
        id: 'queue-retry-delete',
        userId: 'user-1',
        entityType: 'planned_workout',
        entityId: 'deleted-workout',
        operation: 'DELETE',
        structureRevision: null,
        payload: { externalId: '12345' },
        attempts
      })

      expect(result).toBe(false)
      expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith({
        where: {
          status: 'PENDING',
          lastAttempt: null,
          attempts,
          id: 'queue-retry-delete'
        },
        data: expect.objectContaining({
          status: attempts === 0 ? 'PENDING' : 'FAILED',
          attempts: attempts + 1,
          error: 'Provider unavailable'
        })
      })
      expect(prisma.plannedWorkout.findUnique).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
    }
  )
  it.each(['success', 'failure', 'superseded', 'missing integration'])(
    'guards stale helper queue writes on %s',
    async (outcome) => {
      const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
      const lastAttempt = new Date('2026-11-11T00:00:00Z')
      vi.mocked(prisma.syncQueue.updateMany).mockResolvedValueOnce({ count: 0 })
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({ structureRevision: 4 } as any)
      if (outcome === 'missing integration')
        vi.mocked(prisma.integration.findFirst).mockResolvedValue(null)
      vi.mocked(deleteIntervalsPlannedWorkout).mockImplementation(async () => {
        if (outcome === 'failure') throw new Error('provider failure')
      })
      await processSyncQueueItem({
        id: 'stale-owner',
        userId: 'u',
        entityId: 'p',
        entityType: 'planned_workout',
        operation: outcome === 'superseded' ? 'UPDATE' : 'DELETE',
        structureRevision: 3,
        payload: { externalId: '123' },
        attempts: 2,
        status: 'PROCESSING',
        lastAttempt
      })
      expect(prisma.syncQueue.updateMany).toHaveBeenCalledTimes(1)
      expect(prisma.syncQueue.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'stale-owner', status: 'PROCESSING', lastAttempt, attempts: 2 }
        })
      )
      expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
    }
  )
})

describe('retried racing event creation (CW-801)', () => {
  const localEvent = { id: 'event-1', title: 'Race', date: '2026-07-13T00:00:00.000Z' }
  const retry = async (fields = {}) => {
    const { processSyncQueueItem } = await import('../../../../server/utils/intervals-sync')
    return processSyncQueueItem({
      id: 'queue-event',
      userId: 'user-1',
      entityType: 'racing_event',
      entityId: 'event-1',
      operation: 'CREATE',
      payload: localEvent,
      attempts: 0,
      ...fields
    })
  }
  const queueStatuses = () =>
    vi.mocked(prisma.syncQueue.updateMany).mock.calls.map(([args]) => args.data.status)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'integration-1' } as any)
    vi.mocked(prisma.event.update).mockReset()
    vi.mocked(prisma.event.updateMany).mockReset().mockResolvedValue({ count: 0 })
    vi.mocked(prisma.event.findUnique).mockReset()
    vi.mocked(prisma.event.findUnique).mockResolvedValue(localEvent as any)
    vi.mocked(createIntervalsEvent).mockReset()
    vi.mocked(deleteIntervalsEvent).mockReset()
  })

  it('leaves the deleted event alone after its removal, also when that fails for good', async () => {
    const gone = Object.assign(new Error('No record was found'), { code: 'P2025' })
    vi.mocked(prisma.event.update).mockRejectedValue(gone)
    const removal = { operation: 'DELETE', payload: { id: 'event-1', externalId: '900' } }

    await expect(retry(removal)).resolves.toBe(true)

    vi.mocked(deleteIntervalsEvent).mockRejectedValue(new Error('Intervals API error: 500'))
    await expect(retry({ ...removal, attempts: 2 })).resolves.toBe(false)

    expect(queueStatuses()).toEqual(['COMPLETED', 'FAILED'])
    expect(prisma.event.update).not.toHaveBeenCalled()
    expect(prisma.event.updateMany).not.toHaveBeenCalled()
  })

  it('keeps the remote identity, so later edits and deletes reach the same event', async () => {
    const { syncEventToIntervals } = await import('../../../../server/utils/intervals-sync')
    const stored: Record<string, any> = { ...localEvent, externalId: null, source: null }
    const store = (async ({ data }: any) => Object.assign(stored, data)) as any
    vi.mocked(prisma.event.updateMany).mockImplementation(store)
    vi.mocked(prisma.event.findUnique).mockImplementation((async () => stored) as any)
    vi.mocked(createIntervalsEvent)
      .mockRejectedValueOnce(new Error('Intervals API error: 503'))
      .mockResolvedValueOnce({ id: 777 } as any)

    expect((await syncEventToIntervals('CREATE', localEvent, 'user-1')).synced).toBe(false)
    const queued = vi.mocked(prisma.syncQueue.create).mock.calls[0]![0].data
    expect(await retry(queued)).toBe(true)

    expect(stored).toMatchObject({ externalId: '777', source: 'intervals', syncStatus: 'SYNCED' })
    expect(vi.mocked(prisma.event.updateMany).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(prisma.syncQueue.updateMany).mock.invocationCallOrder[0]!
    )

    await syncEventToIntervals('UPDATE', stored, 'user-1')
    await syncEventToIntervals('DELETE', stored, 'user-1')
    expect(updateIntervalsEvent).toHaveBeenCalledWith(expect.anything(), '777', stored)
    expect(deleteIntervalsEvent).toHaveBeenCalledWith(expect.anything(), '777')
  })

  it('sends the event as it is now, not as it was when queued', async () => {
    const edited = { ...localEvent, title: 'A race', priority: 'A', date: new Date('2026-08-01') }
    vi.mocked(prisma.event.findUnique).mockResolvedValue(edited as any)
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 777 } as any)

    expect(await retry()).toBe(true)
    expect(createIntervalsEvent).toHaveBeenCalledWith(expect.anything(), edited)

    const synced = { ...edited, externalId: '777' }
    vi.mocked(prisma.event.findUnique).mockResolvedValue(synced as any)
    expect(await retry({ operation: 'UPDATE' })).toBe(true)
    expect(updateIntervalsEvent).toHaveBeenCalledWith(expect.anything(), '777', synced)
  })

  it('does not create an event that was deleted while queued', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null)

    expect(await retry()).toBe(true)
    expect(createIntervalsEvent).not.toHaveBeenCalled()
    expect(queueStatuses()).toEqual(['SUPERSEDED'])
  })

  it.each([undefined, {}, { id: null }, { id: 'abc' }])(
    'does not report success for the response %s',
    async (response) => {
      vi.mocked(createIntervalsEvent).mockResolvedValue(response as any)
      expect(await retry()).toBe(false)
      expect(queueStatuses()).toEqual(['PENDING'])
      expect(prisma.event.update).not.toHaveBeenCalled()
    }
  )

  it.each([
    [0, 'PENDING'],
    [2, 'FAILED']
  ])('takes the event back when saving fails at attempt %i', async (attempts, status) => {
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 777 } as any)
    vi.mocked(prisma.event.update).mockRejectedValueOnce(new Error('database unavailable'))
    vi.mocked(deleteIntervalsEvent).mockRejectedValue(new Error('Intervals API error: 503'))

    expect(await retry({ attempts })).toBe(false)
    expect(deleteIntervalsEvent).toHaveBeenCalledWith(expect.anything(), '777')
    expect(queueStatuses()).toEqual([status])
    expect(vi.mocked(prisma.syncQueue.updateMany).mock.calls[0]![0].data.error).toBe(
      'database unavailable'
    )
  })
})

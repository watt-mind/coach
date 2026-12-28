import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  enqueueAutomaticWorkoutAnalysesForUser,
  enqueueWorkoutAnalysis
} from '../../../../server/utils/workout-analysis-enqueue'
import { prisma } from '../../../../server/utils/db'
import { dispatchTask, findActiveRunTags } from '../../../../server/utils/task-dispatcher'

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  findActiveRunTags: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    auditLog: { count: vi.fn() },
    workout: {
      updateMany: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

describe('workout analysis enqueue', () => {
  beforeEach(() => vi.clearAllMocks())

  it('claims the workout before triggering analysis', async () => {
    vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 } as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' })

    const result = await enqueueWorkoutAnalysis({
      workoutId: 'workout-1',
      userId: 'user-1',
      currentStatus: 'NOT_STARTED',
      source: 'AUTOMATIC'
    })

    expect(prisma.workout.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'workout-1',
        userId: 'user-1',
        aiAnalysisStatus: 'NOT_STARTED',
        isDuplicate: false
      },
      data: { aiAnalysisStatus: 'PENDING' }
    })
    expect(dispatchTask).toHaveBeenCalledOnce()
    // A fixed id would be ignored while a finished job with it is still retained.
    expect(vi.mocked(dispatchTask).mock.calls[0]![2]).not.toHaveProperty('id')
    expect(result).toEqual({ queued: true, status: 'PENDING', runId: 'run-1' })
  })

  describe('an unfinished analysis', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000)
    const enqueue = (currentStatus: string, updatedAt: Date) =>
      enqueueWorkoutAnalysis({
        workoutId: 'workout-1',
        userId: 'user-1',
        currentStatus,
        updatedAt,
        source: 'MANUAL'
      })

    it.each([
      ['PROCESSING', 14],
      ['PENDING', 4]
    ])('is left alone while %s for %i minutes', async (status, minutes) => {
      await expect(enqueue(status, minutesAgo(minutes))).resolves.toEqual({
        queued: false,
        status
      })
      expect(prisma.workout.updateMany).not.toHaveBeenCalled()
    })

    it.each([
      ['PROCESSING', 16],
      ['PENDING', 6]
    ])('is started again once %s for %i minutes', async (status, minutes) => {
      vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 } as any)
      vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-2' })
      const updatedAt = minutesAgo(minutes)

      await expect(enqueue(status, updatedAt)).resolves.toMatchObject({ queued: true })
      expect(prisma.workout.updateMany).toHaveBeenCalledWith({
        where: { id: 'workout-1', userId: 'user-1', aiAnalysisStatus: status, updatedAt },
        data: { aiAnalysisStatus: 'PENDING' }
      })
    })
  })

  it('does not enqueue when another caller already claimed the workout', async () => {
    vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 0 } as any)
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({ aiAnalysisStatus: 'PENDING' } as any)

    const result = await enqueueWorkoutAnalysis({
      workoutId: 'workout-1',
      userId: 'user-1',
      currentStatus: 'NOT_STARTED',
      source: 'MANUAL'
    })

    expect(dispatchTask).not.toHaveBeenCalled()
    expect(result).toEqual({ queued: false, status: 'PENDING' })
  })

  it('restores the prior status if triggering fails', async () => {
    vi.mocked(prisma.workout.updateMany)
      .mockResolvedValueOnce({ count: 1 } as any)
      .mockResolvedValueOnce({ count: 1 } as any)
    vi.mocked(dispatchTask).mockRejectedValue(new Error('Trigger unavailable'))

    await expect(
      enqueueWorkoutAnalysis({
        workoutId: 'workout-1',
        userId: 'user-1',
        currentStatus: 'FAILED',
        source: 'AUTOMATIC'
      })
    ).rejects.toThrow('Trigger unavailable')

    expect(prisma.workout.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: 'workout-1',
        userId: 'user-1',
        aiAnalysisStatus: 'PENDING'
      },
      data: { aiAnalysisStatus: 'FAILED' }
    })
  })

  it('queues nothing after the AI permission was withdrawn', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      aiAutoAnalyzeWorkouts: true,
      aiConsentGranted: false
    } as any)

    await expect(enqueueAutomaticWorkoutAnalysesForUser('user-1')).resolves.toEqual({
      enabled: false,
      queued: 0
    })
    expect(prisma.workout.findMany).not.toHaveBeenCalled()
  })

  it('runs independently for users with automatic analysis enabled', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ aiAutoAnalyzeWorkouts: true } as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      {
        id: 'workout-1',
        title: 'Intervals',
        date: new Date('2026-07-24T10:00:00Z'),
        type: 'Ride',
        aiAnalysisStatus: 'NOT_STARTED'
      }
    ] as any)
    vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 } as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' })

    await expect(enqueueAutomaticWorkoutAnalysesForUser('user-1')).resolves.toEqual({
      enabled: true,
      queued: 1
    })
  })

  it('goes on after one workout that cannot be queued (CW-1540)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ aiAutoAnalyzeWorkouts: true } as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValue(
      ['w-1', 'w-2'].map((id) => ({
        id,
        title: id,
        date: new Date(),
        type: 'Ride',
        aiAnalysisStatus: 'NOT_STARTED'
      })) as any
    )
    vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 } as any)
    vi.mocked(dispatchTask)
      .mockRejectedValueOnce(new Error('Redis is busy'))
      .mockResolvedValue({ id: 'run-1' })

    await expect(enqueueAutomaticWorkoutAnalysesForUser('user-1')).resolves.toEqual({
      enabled: true,
      queued: 1,
      failed: ['w-1']
    })
  })

  it('queues a workout that was edited during its first analysis', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ aiAutoAnalyzeWorkouts: true } as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { id: 'w-1', title: 'Ride', date: new Date(), type: 'Ride', aiAnalysisStatus: 'OUTDATED' }
    ] as any)
    vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 } as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' })

    await expect(enqueueAutomaticWorkoutAnalysesForUser('user-1')).resolves.toMatchObject({
      queued: 1
    })
    expect(vi.mocked(prisma.workout.findMany).mock.calls[0]![0]!.where!.OR).toContainEqual({
      aiAnalysisStatus: 'OUTDATED',
      aiAnalysis: null
    })
  })

  it.each([
    [2, 1],
    [3, 0]
  ])('after %i automatic attempts, queues a failed workout %i times', async (attempts, queued) => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ aiAutoAnalyzeWorkouts: true } as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { id: 'w-1', title: 'Ride', date: new Date(), type: 'Ride', aiAnalysisStatus: 'FAILED' }
    ] as any)
    vi.mocked(prisma.auditLog.count).mockResolvedValue(attempts)
    vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 } as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' })

    await expect(enqueueAutomaticWorkoutAnalysesForUser('user-1')).resolves.toMatchObject({
      queued
    })
  })

  describe('a claim that was never dispatched', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000)
    const scan = (aiAnalysisStatus: string, updatedAt: Date) => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ aiAutoAnalyzeWorkouts: true } as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { id: 'w-1', title: 'Ride', date: new Date(), type: 'Ride', aiAnalysisStatus, updatedAt }
      ] as any)
      vi.mocked(prisma.auditLog.count).mockResolvedValue(0)
      vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 } as any)
      vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' })
      return enqueueAutomaticWorkoutAnalysesForUser('user-1')
    }

    it.each([
      ['PENDING', 6],
      ['PROCESSING', 16]
    ])('is queued again after %s for %i minutes without a job', async (status, minutes) => {
      vi.mocked(findActiveRunTags).mockResolvedValue(new Set())
      const updatedAt = minutesAgo(minutes)

      expect(await scan(status, updatedAt)).toMatchObject({ queued: 1 })
      expect(findActiveRunTags).toHaveBeenCalledWith('user-1', ['workout:w-1'])
      expect(vi.mocked(prisma.workout.updateMany).mock.calls[0]![0]!.where).toMatchObject({
        aiAnalysisStatus: status,
        updatedAt
      })
      expect(vi.mocked(prisma.workout.findMany).mock.calls[0]![0]!.where!.OR).toContainEqual({
        aiAnalysisStatus: status
      })
    })

    it('stays while its job waits, however long', async () => {
      vi.mocked(findActiveRunTags).mockResolvedValue(new Set(['workout:w-1']))
      expect(await scan('PENDING', minutesAgo(600))).toMatchObject({ queued: 0 })
    })

    it('stays when the jobs cannot be read', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.mocked(findActiveRunTags).mockRejectedValue(new Error('Redis is down'))
      expect(await scan('PENDING', minutesAgo(600))).toMatchObject({ queued: 0 })
    })

    it('stays while it is new, before its job can be there', async () => {
      expect(await scan('PENDING', minutesAgo(1))).toMatchObject({ queued: 0 })
      expect(findActiveRunTags).not.toHaveBeenCalled()
    })
  })

  it('can be limited to workouts that were imported earlier', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      aiAutoAnalyzeWorkouts: true,
      aiConsentGranted: true
    } as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    const createdBefore = new Date('2026-03-01T00:00:00Z')

    await enqueueAutomaticWorkoutAnalysesForUser('user-1', { createdBefore })

    expect(vi.mocked(prisma.workout.findMany).mock.calls[0]![0]!.where).toMatchObject({
      createdAt: { lt: createdBefore }
    })
  })
})

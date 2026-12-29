import { describe, it, expect, vi, beforeEach } from 'vitest'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      updateManyAndReturn: vi.fn(),
      delete: vi.fn()
    },
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) },
    fitFile: { deleteMany: vi.fn() },
    $queryRaw: vi.fn(async () => []),
    personalBest: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn()
  }
}))

describe('workoutRepository', () => {
  const userId = 'user-123'
  const workoutId = 'w-1'
  const mockWorkout = {
    id: workoutId,
    userId,
    title: 'Test Workout',
    date: new Date()
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('getForUser', () => {
    it('should list workouts hiding duplicates by default', async () => {
      vi.mocked(prisma.workout.findMany).mockResolvedValue([mockWorkout] as any)

      await workoutRepository.getForUser(userId)

      expect(prisma.workout.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId,
            isDuplicate: false
          }),
          orderBy: { date: 'desc' }
        })
      )
    })

    it('should break date ties by id when paging by offset', async () => {
      await workoutRepository.getForUser(userId, { limit: 1000, offset: 0 })

      expect(prisma.workout.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ date: 'desc' }, { id: 'desc' }] })
      )
    })

    it('should include duplicates if requested', async () => {
      await workoutRepository.getForUser(userId, { includeDuplicates: true })

      expect(prisma.workout.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId,
            isDuplicate: undefined
          })
        })
      )
    })
  })

  describe('delete', () => {
    it('should delete a workout with userId check', async () => {
      vi.mocked(prisma.workout.delete).mockResolvedValue(mockWorkout as any)
      vi.mocked(prisma.$transaction).mockImplementation(async (run: any) => run(prisma))

      await workoutRepository.delete(workoutId, userId)

      expect(prisma.workout.delete).toHaveBeenCalledWith({
        where: { id: workoutId, userId }
      })
      expect(prisma.fitFile.deleteMany).toHaveBeenCalledWith({ where: { workoutId, userId } })
    })
  })

  describe('getById', () => {
    it('should find workout by id and user', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(mockWorkout as any)

      const result = await workoutRepository.getById(workoutId, userId)

      expect(prisma.workout.findFirst).toHaveBeenCalledWith({
        where: { id: workoutId, userId },
        include: undefined
      })
      expect(result).toEqual(mockWorkout)
    })
  })

  describe('updateStatus', () => {
    it('should update aiAnalysisStatus', async () => {
      vi.mocked(prisma.workout.update).mockResolvedValue(mockWorkout as any)
      await workoutRepository.updateStatus(workoutId, 'COMPLETED')

      expect(prisma.workout.update).toHaveBeenCalledWith({
        where: { id: workoutId },
        data: { aiAnalysisStatus: 'COMPLETED' }
      })
    })
  })

  describe('markAnalysisOutdated', () => {
    it('takes the scores away from an earlier analysis whose latest attempt failed', async () => {
      vi.mocked(prisma.workout.updateManyAndReturn).mockResolvedValueOnce([])
      vi.mocked(prisma.workout.updateMany).mockResolvedValueOnce({ count: 1 } as any)

      expect(await workoutRepository.markAnalysisOutdated(workoutId)).toBe(false)

      const { data } = vi.mocked(prisma.workout.updateMany).mock.calls[0]![0]
      expect(data).toMatchObject({ overallScore: null, technicalScore: null })
      expect(data).not.toHaveProperty('aiAnalysisStatus')
    })
  })

  describe('upsert', () => {
    it.each([
      {
        edited: [],
        update: { averageHr: 130 },
        expected: { averageHr: 130, tss: null, tssEstimate: null }
      },
      {
        edited: [],
        update: { durationSec: 4800, tss: 54 },
        expected: { durationSec: 4800, tss: 54 }
      },
      {
        edited: [],
        update: { durationSec: 4800 },
        expected: { durationSec: 4800, tss: null, tssEstimate: null }
      },
      { edited: ['durationSec'], update: { durationSec: 4800 }, expected: {} },
      { edited: ['tss'], update: { durationSec: 4800 }, expected: { durationSec: 4800 } }
    ])(
      'invalidates an estimate when its inputs change ($update, edits $edited)',
      async ({ edited, update, expected }) => {
        const stored = {
          ...mockWorkout,
          source: 'polar',
          durationSec: 2400,
          averageHr: 151,
          tss: 42,
          tssEstimate: 42,
          manuallyEditedFields: edited
        }
        vi.mocked(prisma.workout.findUnique).mockResolvedValue(stored as any)
        vi.mocked(prisma.workout.upsert).mockResolvedValue(stored as any)
        vi.mocked(prisma.$transaction).mockImplementation(async (run: any) => run(prisma))

        await workoutRepository.upsert(userId, 'polar', '1', {} as any, update)

        expect(vi.mocked(prisma.workout.upsert).mock.calls[0]![0].update).toEqual(expected)
      }
    )

    it('leaves the values the athlete corrected out of the update', async () => {
      vi.mocked(prisma.workout.findUnique).mockResolvedValue({
        ...mockWorkout,
        isDuplicate: true,
        manuallyEditedFields: ['title', 'tss', 'trainingLoad']
      } as any)
      vi.mocked(prisma.workout.upsert).mockResolvedValue(mockWorkout as any)
      vi.mocked(prisma.$transaction).mockImplementation(async (run: any) => run(prisma))
      const update = { title: 'Provider', description: 'New', tss: null, trainingLoad: null }

      await workoutRepository.upsert(userId, 'strava', '1', {} as any, update)

      expect(vi.mocked(prisma.workout.upsert).mock.calls[0]![0].update).toEqual({
        description: 'New'
      })
    })
  })
})

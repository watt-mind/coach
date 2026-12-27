import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shiftPlanDates } from '../../../../server/utils/plan-logic'
import { prisma } from '../../../../server/utils/db'

// Mock prisma
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
    trainingBlock: {
      findMany: vi.fn()
    },
    trainingWeek: {
      findMany: vi.fn()
    },
    plannedWorkout: {
      findMany: vi.fn()
    }
  }
}))

const today = new Date('2026-03-10T00:00:00Z')
const sqlOf = (start: string) =>
  expect.arrayContaining([expect.stringContaining(start)]) as unknown as TemplateStringsArray

describe('Plan Logic Utils', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
  })

  describe('shiftPlanDates', () => {
    it('should do nothing if daysDelta is 0', async () => {
      await shiftPlanDates('plan1', 1, 0, today)
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
    })

    it('should shift blocks, weeks, and workouts', async () => {
      const planId = 'plan1'
      const fromOrder = 1
      const daysDelta = 7

      vi.mocked(prisma.trainingBlock.findMany).mockResolvedValue([
        { id: 'block1' },
        { id: 'block2' }
      ] as any)

      vi.mocked(prisma.trainingWeek.findMany).mockResolvedValue([
        { id: 'week1' },
        { id: 'week2' }
      ] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { id: 'workout1', date: today }
      ] as any)

      await shiftPlanDates(planId, fromOrder, daysDelta, today)

      // 1. Shift TrainingBlock
      expect(prisma.$executeRaw).toHaveBeenCalledWith(
        sqlOf('UPDATE "TrainingBlock"'),
        daysDelta,
        planId,
        fromOrder
      )

      // 2. Fetch shifted blocks
      expect(prisma.trainingBlock.findMany).toHaveBeenCalledWith({
        where: {
          trainingPlanId: planId,
          order: { gt: fromOrder }
        },
        select: { id: true }
      })

      // 3. Shift TrainingWeek
      expect(prisma.$executeRaw).toHaveBeenCalledWith(
        sqlOf('UPDATE "TrainingWeek"'),
        daysDelta,
        daysDelta,
        ['block1', 'block2']
      )

      // 4. Shift only the upcoming PlannedWorkouts
      expect(vi.mocked(prisma.plannedWorkout.findMany).mock.calls[0]![0]!.where).toEqual({
        trainingWeekId: { in: ['week1', 'week2'] },
        date: { gte: today },
        OR: [{ completed: false }, { completed: null }],
        completionStatus: { not: 'COMPLETED' },
        completedWorkouts: { none: { isDuplicate: false } }
      })
      expect(prisma.$executeRaw).toHaveBeenCalledWith(
        sqlOf('UPDATE "PlannedWorkout"'),
        daysDelta,
        expect.any(Date),
        ['workout1']
      )
    })

    it.each([
      ['2026-03-16', false],
      ['2026-03-17', true]
    ])('moves a workout on %s a week earlier only if it stays upcoming', async (date, moves) => {
      vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
      vi.mocked(prisma.trainingBlock.findMany).mockResolvedValue([{ id: 'block1' }] as any)
      vi.mocked(prisma.trainingWeek.findMany).mockResolvedValue([{ id: 'week1' }] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { id: 'workout1', date: new Date(date) }
      ] as any)

      const shift = shiftPlanDates('plan1', 1, -7, today)
      if (moves) await expect(shift).resolves.toEqual(['workout1'])
      else await expect(shift).rejects.toMatchObject({ statusCode: 409 })
    })

    it('runs a standalone shift in one transaction', async () => {
      vi.mocked(prisma.trainingBlock.findMany).mockResolvedValue([])
      await shiftPlanDates('plan1', 1, 7, today)
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    })

    it('uses only the given transaction client', async () => {
      const tx = {
        $executeRaw: vi.fn(),
        trainingBlock: { findMany: vi.fn().mockResolvedValue([{ id: 'block1' }]) },
        trainingWeek: { findMany: vi.fn().mockResolvedValue([{ id: 'week1' }]) },
        plannedWorkout: { findMany: vi.fn().mockResolvedValue([{ id: 'workout1', date: today }]) }
      }

      await expect(shiftPlanDates('plan1', 1, 7, today, tx as any)).resolves.toEqual(['workout1'])

      expect(tx.$executeRaw).toHaveBeenCalledTimes(3)
      expect(prisma.$transaction).not.toHaveBeenCalled()
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
      expect(prisma.trainingBlock.findMany).not.toHaveBeenCalled()
      expect(prisma.trainingWeek.findMany).not.toHaveBeenCalled()
    })

    it('should not shift weeks if no blocks found', async () => {
      vi.mocked(prisma.trainingBlock.findMany).mockResolvedValue([])

      await shiftPlanDates('plan1', 1, 7, today)

      // Should call first update on blocks
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1)
      expect(prisma.trainingBlock.findMany).toHaveBeenCalled()
      // Should NOT call update on weeks or workouts
      // The first call is for blocks. Subsequent calls are inside if (shiftedBlockIds.length > 0)
    })
  })

  // calculateWeekTargets moved to server/utils/plans/week-targets.ts (CW-318);
  // see tests/unit/server/utils/plans/week-targets.test.ts
})

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shiftPlanDates, trackPlanFueling } from '../../../../server/utils/plan-logic'
import { refreshStoredFuelingPlans } from '../../../../server/utils/nutrition/refresh-stored-fueling'
import { prisma } from '../../../../server/utils/db'

vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

vi.mock('../../../../server/utils/plans/moved-sessions', () => ({
  findOtherDays: vi.fn(async () => new Map())
}))
// Mock prisma
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    event: { findMany: vi.fn(async () => []) },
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

  describe('trackPlanFueling', () => {
    const day = (date: string) => new Date(`${date}T00:00:00Z`)

    it('refreshes the old and new days of changed workouts once', async () => {
      vi.mocked(prisma.plannedWorkout.findMany)
        .mockResolvedValueOnce([
          { id: 'moved', date: day('2026-03-16') },
          { id: 'deleted', date: day('2026-03-17') },
          { id: 'kept', date: day('2026-03-18') }
        ] as any)
        .mockResolvedValueOnce([
          { id: 'moved', date: day('2026-03-23') },
          { id: 'kept', date: day('2026-03-18') }
        ] as any)

      const refresh = await trackPlanFueling('user1', 'plan1', today)
      await refresh()

      expect(refreshStoredFuelingPlans).toHaveBeenCalledExactlyOnceWith(
        'user1',
        [day('2026-03-16'), day('2026-03-23'), day('2026-03-17')],
        'PlanChange'
      )
    })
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

    it('leaves the races of the athlete on their day, but not a race copied from a template (CW-1476)', async () => {
      const session = (id: string, values: object = {}) => ({
        id,
        userId: 'user1',
        externalId: id,
        category: null,
        managedBy: 'COACH_WATTS',
        date: today,
        ...values
      })
      vi.mocked(prisma.trainingBlock.findMany).mockResolvedValue([{ id: 'block1' }] as any)
      vi.mocked(prisma.trainingWeek.findMany).mockResolvedValue([{ id: 'week1' }] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        session('ride'),
        session('with-event'),
        session('imported', { category: 'RACE_A', managedBy: 'USER' }),
        session('copied', { category: 'RACE_A' })
      ] as any)
      vi.mocked(prisma.event.findMany).mockResolvedValueOnce([{ externalId: 'with-event' }] as any)

      expect(await shiftPlanDates('plan1', 1, 7, today)).toEqual(['ride', 'copied'])
    })

    it('locks the workouts before it checks which ones are open', async () => {
      vi.mocked(prisma.trainingBlock.findMany).mockResolvedValue([{ id: 'block1' }] as any)
      vi.mocked(prisma.trainingWeek.findMany).mockResolvedValue([{ id: 'week1' }] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])

      await shiftPlanDates('plan1', 1, 7, today)

      expect(prisma.$queryRaw).toHaveBeenCalledWith(sqlOf('FROM "PlannedWorkout"'), ['week1'])
      expect(vi.mocked(prisma.$queryRaw).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(prisma.plannedWorkout.findMany).mock.invocationCallOrder[0]!
      )
    })

    it('runs a standalone shift in one transaction', async () => {
      vi.mocked(prisma.trainingBlock.findMany).mockResolvedValue([])
      await shiftPlanDates('plan1', 1, 7, today)
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    })

    it('uses only the given transaction client', async () => {
      const tx = {
        $executeRaw: vi.fn(),
        $queryRaw: vi.fn(),
        event: { findMany: vi.fn(async () => []) },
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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readCurrentPlan } from '../../../../../server/utils/plans/live-week'

const db = vi.hoisted(() => ({
  plannedWorkout: { findMany: vi.fn() },
  trainingPlan: { findFirst: vi.fn() },
  weeklyTrainingPlan: { findFirst: vi.fn() }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: db }))

const day = (date: string, time = '00:00') => new Date(`${date}T${time}:00Z`)

describe('readCurrentPlan', () => {
  beforeEach(() => {
    db.weeklyTrainingPlan.findFirst.mockResolvedValue(null)
    db.plannedWorkout.findMany.mockResolvedValue([])
  })

  it('finds a week that starts at a time of day on its first day', async () => {
    const weeks = [
      { id: 'before', startDate: day('2026-12-21', '08:30'), endDate: day('2026-12-27', '08:30') },
      { id: 'first', startDate: day('2026-12-28', '08:30'), endDate: day('2027-01-03', '08:30') }
    ]
    db.trainingPlan.findFirst.mockImplementation(async ({ include }: any) => {
      const { startDate, endDate } = include.blocks.include.weeks.where
      return {
        blocks: [
          {
            weeks: weeks.filter(
              (week) => week.startDate <= startDate.lte && week.endDate >= endDate.gte
            )
          }
        ]
      }
    })

    expect((await readCurrentPlan('user-1', day('2026-12-28'))).week).toMatchObject({
      weekStartDate: day('2026-12-28'),
      weekEndDate: day('2027-01-03')
    })
    expect((await readCurrentPlan('user-1', day('2026-12-27'))).trainingWeek?.id).toBe('before')
  })
})

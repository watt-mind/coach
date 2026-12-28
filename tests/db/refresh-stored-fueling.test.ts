import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  refreshStoredFuelingPlans,
  upcomingFuelingDays
} from '../../server/utils/nutrition/refresh-stored-fueling'
import { metabolicService } from '../../server/utils/services/metabolicService'

vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

const userId = 'refresh-fueling-user'
const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
const days = upcomingFuelingDays(today)
const clear = () => prisma.user.deleteMany({ where: { id: userId } })

/** What is stored per day, by its distance from today. */
const stored = async () =>
  (await prisma.nutrition.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map((row) => ({
    day: days.findIndex((day) => day.getTime() === row.date.getTime()),
    carbsGoal: row.carbsGoal,
    caloriesGoal: row.caloriesGoal,
    // Windows carry random ids and the time of the calculation
    totals: (row.fuelingPlan as any)?.dailyTotals
  }))

describe('refreshing the stored targets of two weeks (CW-1301)', () => {
  beforeEach(async () => {
    await clear()
    await prisma.user.create({
      data: {
        id: userId,
        email: 'refresh-fueling@example.test',
        ftp: 250,
        weight: 70,
        timezone: 'UTC',
        nutritionTrackingEnabled: true
      }
    })
    // Long rides, whose carbohydrate partly moves to the days before
    await prisma.plannedWorkout.createMany({
      data: [2, 5, 9, 15].map((index) => ({
        id: `refresh-fueling-${index}`,
        userId,
        externalId: `refresh-fueling-${index}`,
        date: new Date(today.getTime() + index * 86_400_000),
        title: 'Ride',
        type: 'Ride',
        durationSec: 5 * 3600,
        workIntensity: 0.8
      }))
    })
    // Day 3 has no row, day 8 is locked by hand
    await prisma.nutrition.createMany({
      data: days
        .filter((_, index) => index !== 3)
        .map((date) => ({ userId, date, carbsGoal: 1, isManualLock: date === days[8] }))
    })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('gives the same targets as day by day, and leaves missing and locked days alone', async () => {
    for (const [index, date] of days.entries()) {
      if (index !== 3) await metabolicService.calculateFuelingPlanForDate(userId, date)
    }
    const expected = await stored()
    await prisma.nutrition.updateMany({
      where: { userId, isManualLock: false },
      data: { carbsGoal: 1, caloriesGoal: 1 }
    })

    const single = vi.spyOn(metabolicService, 'calculateFuelingPlanForDate')
    await refreshStoredFuelingPlans(userId, days, 'Test')

    expect(single).not.toHaveBeenCalled()
    expect(await stored()).toEqual(expected)
    expect(expected).toHaveLength(days.length - 1)
    expect(expected.find(({ day }) => day === 8)!.carbsGoal).toBe(1)
  })
})

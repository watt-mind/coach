import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readCurrentPlan, readLiveWeek } from '../../../../../server/utils/plans/live-week'
import { describePlanOfDay } from '../../../../../server/utils/plans/plan-of-day'

const db = vi.hoisted(() => ({
  plannedWorkout: { findMany: vi.fn() },
  trainingWeek: { findMany: vi.fn() },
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

  it('counts no load of a rest day, and orders unpadded times as times', async () => {
    const row = { date: day('2026-12-28'), title: 'Ride', type: 'Ride', durationSec: 3600, tss: 50 }
    db.plannedWorkout.findMany.mockResolvedValue([
      { ...row, id: 'evening', startTime: '18:00' },
      { ...row, id: 'morning', startTime: '7:30' },
      { ...row, id: 'open', startTime: null },
      { ...row, id: 'rest', date: day('2026-12-29'), type: 'Rest', durationSec: 2700, tss: 35 }
    ])
    const range = { weekStartDate: day('2026-12-28'), weekEndDate: day('2027-01-03') }
    const week = await readLiveWeek('user-1', range)

    expect(week).toMatchObject({ workoutCount: 3, totalMinutes: 180, totalTss: 150 })
    expect(week.days.map(({ workout_id }) => workout_id)).toEqual([
      'morning',
      'evening',
      'open',
      'rest'
    ])
  })

  it('adds up the seconds of the sessions unrounded', async () => {
    db.plannedWorkout.findMany.mockResolvedValue([
      { id: 'a', date: day('2026-12-28'), title: 'Ride', type: 'Ride', durationSec: 1830 }
    ])
    const range = { weekStartDate: day('2026-12-28'), weekEndDate: day('2027-01-03') }

    expect(await readLiveWeek('user-1', range)).toMatchObject({
      totalSeconds: 1830,
      totalMinutes: 31
    })
  })

  describe('without a week of the active plan today (CW-1562)', () => {
    const today = day('2026-12-28')
    const plan = (name: string, startDate: Date, weeks: object[] = []) => ({
      name,
      goal: null,
      blocks: [{ startDate, durationWeeks: 2, weeks }]
    })
    const findPlans = (active: object, replaced: object | null) =>
      db.trainingPlan.findFirst.mockImplementation(async ({ where }: any) =>
        where.status === 'ACTIVE' ? active : replaced
      )

    it('goes by the replaced plan until the next one starts', async () => {
      const week = { id: 'kept', startDate: today, endDate: day('2027-01-03'), tssTarget: 300 }
      const next = plan('Next', day('2027-01-04'))
      findPlans(next, plan('Old', day('2026-12-21'), [week]))

      const current = await readCurrentPlan('user-1', today)
      expect(current).toMatchObject({
        trainingPlan: { name: 'Old' },
        trainingWeek: { id: 'kept' },
        week: { targetTss: 300 },
        planOfDay: { nextPlan: { name: 'Next' }, startsOn: '2027-01-04', endedOn: null }
      })
      expect(describePlanOfDay(current.planOfDay, 'UTC', today)).toEqual([
        'The training plan "Old" covers today. It was replaced and runs until the next one starts.',
        'The next training plan "Next" starts on 2027-01-04.'
      ])
    })

    it('counts the days from the start of the next plan with its targets', async () => {
      const week = (start: string, end: string, minutes: number, tssTarget: number) => ({
        id: start,
        startDate: day(start),
        endDate: day(end),
        volumeTargetMinutes: minutes,
        tssTarget
      })
      const kept = week('2026-12-28', '2027-01-03', 420, 350)
      findPlans(plan('Next', day('2026-12-31')), plan('Old', day('2026-12-21'), [kept]))
      db.trainingWeek.findMany.mockResolvedValue([week('2026-12-31', '2027-01-06', 140, 70)])

      const current = await readCurrentPlan('user-1', today)
      // Three days of an hour and 50 TSS, four of 20 minutes and 10 TSS
      expect(current.week).toMatchObject({ targetMinutes: 260, targetTss: 190 })
    })

    it('says that a plan has ended, and does not look for a replaced one', async () => {
      findPlans(plan('Done', day('2026-12-07')), plan('Old', day('2026-12-21')))
      const { planOfDay, week } = await readCurrentPlan('user-1', today)
      expect(week).toBeNull()
      expect(planOfDay).toMatchObject({ plan: { name: 'Done' }, endedOn: '2026-12-20' })
      expect(describePlanOfDay(planOfDay, 'UTC', today)).toEqual([
        expect.stringContaining('The training plan "Done" ended on 2026-12-20.')
      ])
    })
  })
})

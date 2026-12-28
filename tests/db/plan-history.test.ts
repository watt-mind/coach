import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { relinkPlanWorkouts } from '../../server/utils/plan-logic'
import { planService } from '../../server/utils/services/planService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))

const userId = 'plan-history-user'
const day = (value: string) => new Date(`${value}T00:00:00Z`)
const plus = (value: string, days: number) => new Date(day(value).getTime() + days * 86_400_000)
const iso = (date: Date) => date.toISOString().slice(0, 10)

/** Contiguous blocks from 7 December 2026, without workouts. */
async function seedPlan(durations: number[]) {
  let start = '2026-12-07'
  const blocks = durations.map((durationWeeks, index) => {
    const blockStart = start
    start = iso(plus(start, durationWeeks * 7))
    return {
      order: index + 1,
      name: `Block ${index + 1}`,
      type: 'BASE',
      primaryFocus: 'AEROBIC_ENDURANCE',
      startDate: day(blockStart),
      durationWeeks,
      weeks: {
        create: Array.from({ length: durationWeeks }, (_, i) => ({
          weekNumber: i + 1,
          startDate: plus(blockStart, i * 7),
          endDate: plus(blockStart, i * 7 + 6),
          volumeTargetMinutes: 300,
          tssTarget: 300
        }))
      }
    }
  })
  return prisma.trainingPlan.create({
    data: {
      userId,
      status: 'ACTIVE',
      startDate: day('2026-12-07'),
      blocks: { create: blocks }
    },
    include: {
      blocks: {
        orderBy: { order: 'asc' },
        include: { weeks: { orderBy: { weekNumber: 'asc' } } }
      }
    }
  })
}

const addWorkout = (title: string, date: string, trainingWeekId: string, data: object = {}) =>
  prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: `history-${title}`,
      title,
      date: day(date),
      trainingWeekId,
      managedBy: 'COACH_WATTS',
      ...data
    }
  })

const workouts = () =>
  prisma.plannedWorkout.findMany({
    where: { userId },
    orderBy: { date: 'asc' },
    include: { trainingWeek: true }
  })

const replan = (planId: string, blocks: Array<{ id: string }>, durations: number[]) =>
  planService.replanStructure(
    userId,
    planId,
    blocks.map(({ id }, index) => ({
      id,
      name: `Block ${index + 1}`,
      type: 'BASE',
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks: durations[index],
      order: index + 1
    }))
  )

beforeEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: { id: userId, email: `${userId}@example.com`, timezone: 'UTC' }
  })
})

afterAll(async () => {
  vi.useRealTimers()
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

describe('a change of the plan structure', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.useFakeTimers({ now: new Date('2027-01-02T12:00:00Z'), toFake: ['Date'] })
  })

  it('keeps a missed workout of a removed week and its event', async () => {
    const plan = await seedPlan([4])
    const lastWeek = plan.blocks[0]!.weeks[3]!.id
    await prisma.integration.create({
      data: { userId, provider: 'intervals', accessToken: 'token' }
    })
    await addWorkout('missed', '2026-12-29', lastWeek, { externalId: '101' })
    await addWorkout('coming', '2027-01-03', lastWeek, { externalId: '102' })

    await replan(plan.id, plan.blocks, [3])

    expect(await workouts()).toMatchObject([{ title: 'missed', trainingWeekId: null }])
    const removals = await prisma.syncQueue.findMany({ where: { userId, operation: 'DELETE' } })
    expect(removals.map((item) => item.payload)).toEqual([{ externalId: '102' }])
  })

  it('links a completed workout to the week that holds its date after a shift', async () => {
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'))
    // The second block starts on 28 December.
    const plan = await seedPlan([3, 2])
    const [first, second] = plan.blocks
    await addWorkout('done', '2026-12-29', second!.weeks[0]!.id, { completed: true })

    await replan(plan.id, [first!, second!], [4, 2])

    const [done] = await workouts()
    expect(iso(done!.date)).toBe('2026-12-29')
    expect(done!.trainingWeek).toMatchObject({ blockId: first!.id, weekNumber: 4 })
  })

  it('links up to the last day of a week, and only within the plan', async () => {
    const plan = await seedPlan([2])
    const other = await seedPlan([4])
    const [first, second] = plan.blocks[0]!.weeks
    const sunday = await addWorkout('sunday', '2026-12-13', second!.id)
    const monday = await addWorkout('monday', '2026-12-14', first!.id)
    const outside = await addWorkout('outside', '2026-12-21', second!.id)
    const otherWeek = other.blocks[0]!.weeks[3]!.id
    await addWorkout('untouched', '2026-12-08', otherWeek)

    const ids = [sunday, monday, outside].map(({ id }) => id)
    // Weeks saved with times of the day still count by calendar day.
    await prisma.trainingWeek.update({
      where: { id: first!.id },
      data: { endDate: new Date('2026-12-13T23:59:59Z') }
    })
    await prisma.$transaction((tx) => relinkPlanWorkouts(tx, plan.id, ids))
    await prisma.$transaction((tx) => relinkPlanWorkouts(tx, plan.id, ids))

    expect((await workouts()).map((w) => [w.title, w.trainingWeekId])).toEqual([
      ['untouched', otherWeek],
      ['sunday', first!.id],
      ['monday', second!.id],
      ['outside', null]
    ])
  })

  it("removes from the athlete's own day on", async () => {
    // Still 1 January in Los Angeles.
    vi.setSystemTime(new Date('2027-01-02T05:00:00Z'))
    await prisma.user.update({ where: { id: userId }, data: { timezone: 'America/Los_Angeles' } })
    const plan = await seedPlan([4])
    const week = plan.blocks[0]!.weeks[3]!.id
    await addWorkout('yesterday', '2026-12-31', week)
    await addWorkout('today', '2027-01-01', week)
    await addWorkout('done today', '2027-01-01', week, { completed: true })
    await addWorkout('own', '2027-01-02', week, { managedBy: 'USER' })

    await replan(plan.id, plan.blocks, [3])

    expect((await workouts()).map((w) => [w.title, w.trainingWeekId])).toEqual([
      ['yesterday', null],
      ['done today', null],
      ['own', null]
    ])
  })

  it('detaches a past workout that no week holds anymore', async () => {
    // Removing the first block moves the second one to 7 December, which ends before the 29th.
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'))
    const plan = await seedPlan([3, 1])
    const second = plan.blocks[1]!
    await addWorkout('done', '2026-12-29', second.weeks[0]!.id, { completed: true })

    await replan(plan.id, [second], [1])

    expect(await workouts()).toMatchObject([{ title: 'done', trainingWeekId: null }])
  })
})

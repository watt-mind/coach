import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { recoveryTargets, saveWeekOff } from '../../server/utils/plans/change-week'
import { clearEndedPlans, findDaysToClear } from '../../server/utils/plans/replaced-plans'
import {
  clearFuturePlanWorkouts,
  removeGeneratedPlannedWorkouts
} from '../../server/utils/planned-workout-service'
import { shiftPlanDates } from '../../server/utils/plan-logic'
import { planService } from '../../server/utils/services/planService'

vi.mock('../../server/utils/auth-guard', () => ({ requireAuth: async () => ({ id: userId }) }))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: userId } })
}))
vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../server/utils/nutrition/refresh-stored-fueling', async (original) => ({
  ...(await original<object>()),
  refreshStoredFuelingPlans: vi.fn()
}))

const userId = 'plan-changes-user'
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async () => ({}))
const day = (value: string) => new Date(`${value}T00:00:00Z`)
const plus = (value: string, days: number) => new Date(day(value).getTime() + days * 86_400_000)
const iso = (date: Date) => date.toISOString().slice(0, 10)

/** Contiguous base blocks, by default from Monday 4 January 2027. */
async function seedPlan(durations: number[], data: object = {}, start = '2027-01-04') {
  let next = start
  const blocks = durations.map((durationWeeks, index) => {
    const blockStart = next
    next = iso(plus(blockStart, durationWeeks * 7))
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
          tssTarget: 250
        }))
      }
    }
  })
  return prisma.trainingPlan.create({
    data: { userId, status: 'ACTIVE', startDate: day(start), blocks: { create: blocks }, ...data },
    include: {
      blocks: {
        orderBy: { order: 'asc' },
        include: { weeks: { orderBy: { weekNumber: 'asc' } } }
      }
    }
  })
}

const addWorkout = (title: string, date: string, trainingWeekId: string | null, data = {}) =>
  prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: `changes-${title}`,
      title,
      date: day(date),
      type: 'Ride',
      trainingWeekId,
      managedBy: 'COACH_WATTS',
      ...data
    }
  })

const calendar = async () =>
  Object.fromEntries(
    (await prisma.plannedWorkout.findMany({ where: { userId } })).map((w) => [w.title, iso(w.date)])
  )

const addWeeklyPlan = (weekStart: string, trainingPlanId: string) =>
  prisma.weeklyTrainingPlan.create({
    data: {
      userId,
      weekStartDate: day(weekStart),
      weekEndDate: plus(weekStart, 6),
      daysPlanned: 7,
      status: 'ACTIVE',
      generatedBy: 'AI',
      planJson: { trainingPlanId, days: [] }
    }
  })
const weeklyStatuses = async () =>
  (
    await prisma.weeklyTrainingPlan.findMany({
      where: { userId },
      orderBy: { weekStartDate: 'asc' }
    })
  ).map(({ status }) => status)

beforeEach(async () => {
  vi.useRealTimers()
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: { id: userId, email: `${userId}@example.com`, timezone: 'UTC' }
  })
  vi.useFakeTimers({ now: new Date('2027-01-02T12:00:00Z'), toFake: ['Date'] })
})

afterAll(async () => {
  vi.useRealTimers()
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

describe('a move of the plan (CW-1516)', () => {
  /** Makes the first block a week longer, which moves the second block from 11 to 18 January. */
  const lengthenFirstBlock = async (plan: Awaited<ReturnType<typeof seedPlan>>) =>
    planService.replanStructure(
      userId,
      plan.id,
      plan.blocks.map((block, index) => ({
        id: block.id,
        name: block.name,
        type: block.type,
        primaryFocus: block.primaryFocus,
        durationWeeks: block.durationWeeks + (index === 0 ? 1 : 0),
        order: index + 1
      }))
    )

  it('puts no session on a day of a race, an illness or without time to train', async () => {
    const plan = await seedPlan([1, 1])
    const week = plan.blocks[1]!.weeks[0]!.id
    await addWorkout('monday', '2027-01-11', week)
    await addWorkout('tuesday', '2027-01-12', week)
    await addWorkout('wednesday', '2027-01-13', week)
    await addWorkout('saturday', '2027-01-16', week)
    await addWorkout('own', '2027-01-21', null, { managedBy: 'USER' })
    await prisma.event.create({ data: { userId, title: 'Race', date: day('2027-01-23') } })
    await prisma.calendarNote.create({
      data: {
        userId,
        title: 'Flu',
        category: 'SICK',
        startDate: day('2027-01-19'),
        externalId: 'flu',
        source: 'manual'
      }
    })
    await prisma.trainingAvailability.create({
      data: { userId, dayOfWeek: 0, slots: [] }
    })

    const result = await lengthenFirstBlock(plan)

    // Sunday 24 January has no time to train, and Thursday holds a session of the athlete.
    expect(await calendar()).toEqual({
      monday: '2027-01-18',
      tuesday: '2027-01-22',
      wednesday: '2027-01-20',
      own: '2027-01-21',
      saturday: '2027-01-16'
    })
    expect(result).toEqual({ success: true, workoutsNotMoved: 1 })
  })

  it('removes only the sessions of a dropped week that the question named (CW-1633)', async () => {
    const plan = await seedPlan([1, 1])
    const [first, second] = plan.blocks
    const week = second!.weeks[0]!.id
    const asked = await addWorkout('asked', '2027-01-11', week)
    await addWorkout('generated since', '2027-01-12', week)
    const { id, name, type, primaryFocus, durationWeeks } = first!

    await planService.replanStructure(
      userId,
      plan.id,
      [{ id, name, type, primaryFocus, durationWeeks, order: 1 }],
      undefined,
      [asked.id]
    )
    expect(await prisma.plannedWorkout.findMany({ where: { userId } })).toMatchObject([
      { title: 'generated since', date: day('2027-01-12'), trainingWeekId: null }
    ])
  })

  it('keeps a skipped session skipped, and a done one on its day (CW-1633)', async () => {
    const plan = await seedPlan([1, 1])
    const week = plan.blocks[1]!.weeks[0]!.id
    const skipped = await addWorkout('skipped', '2027-01-11', week, {
      completionStatus: 'SKIPPED'
    })
    await addWorkout('done', '2027-01-12', week, { completed: true })
    const ridden = await addWorkout('ridden', '2027-01-13', week)
    await prisma.workout.create({
      data: {
        userId,
        externalId: 'ridden',
        source: 'manual',
        title: 'Ridden',
        type: 'Ride',
        date: day('2027-01-13'),
        durationSec: 3600,
        plannedWorkoutId: ridden.id
      }
    })
    const status = async () =>
      (await prisma.plannedWorkout.findUnique({ where: { id: skipped.id } }))?.completionStatus

    await lengthenFirstBlock(plan)
    const kept = { done: '2027-01-12', ridden: '2027-01-13' }
    expect(await calendar()).toEqual({ skipped: '2027-01-18', ...kept })
    expect(await status()).toBe('SKIPPED')

    // As when a block is added in front of it
    await shiftPlanDates(plan.id, 1, 7, day('2027-01-02'))
    expect(await calendar()).toEqual({ skipped: '2027-01-25', ...kept })
    expect(await status()).toBe('SKIPPED')
    expect(await prisma.syncQueue.count({ where: { userId } })).toBe(0)
  })

  it('says nothing about days when every session moved along', async () => {
    const plan = await seedPlan([1, 1])
    await addWorkout('monday', '2027-01-11', plan.blocks[1]!.weeks[0]!.id)

    expect(await lengthenFirstBlock(plan)).toEqual({ success: true })
    expect(await calendar()).toEqual({ monday: '2027-01-18' })
  })
})

describe('a replaced plan (CW-1516)', () => {
  it('loses only its open sessions on the days of the saved block', async () => {
    const old = await seedPlan([3], { status: 'ARCHIVED' })
    const [first, second, third] = old.blocks[0]!.weeks
    await addWorkout('before', '2027-01-10', first!.id)
    await addWorkout('open', '2027-01-11', second!.id)
    await addWorkout('done', '2027-01-12', second!.id, { completed: true })
    await addWorkout('own', '2027-01-13', second!.id, { managedBy: 'USER' })
    await addWorkout('kept', '2027-01-14', second!.id)
    await addWorkout('later', '2027-01-18', third!.id)
    await addWeeklyPlan('2027-01-04', old.id)
    await addWeeklyPlan('2027-01-11', old.id)
    await addWeeklyPlan('2027-01-18', old.id)
    const kept = await prisma.plannedWorkout.findFirstOrThrow({ where: { userId, title: 'kept' } })

    const { dates } = await prisma.$transaction((tx) =>
      clearEndedPlans(tx, userId, { from: day('2027-01-11'), to: day('2027-01-17') }, [kept.id])
    )

    expect(Object.keys(await calendar()).sort()).toEqual(['before', 'done', 'kept', 'later', 'own'])
    expect(dates.map(iso)).toContain('2027-01-11')
    expect(await weeklyStatuses()).toEqual(['ACTIVE', 'ARCHIVED', 'ACTIVE'])
  })

  /** The first block was never generated, so the old session of its days is still there. */
  const seedWaitingPlan = async () => {
    const old = await seedPlan([3], { status: 'ARCHIVED' })
    const [first, second] = old.blocks[0]!.weeks
    await addWorkout('old, before the start', '2027-01-06', first!.id)
    await addWorkout('old, waiting', '2027-01-12', second!.id)
    await addWorkout('old, own', '2027-01-13', second!.id, { managedBy: 'USER' })
    const plan = await seedPlan([1, 1], {}, '2027-01-11')
    const saved = plan.blocks[1]!.weeks[0]!
    await prisma.trainingWeek.update({ where: { id: saved.id }, data: { explanation: 'Saved.' } })
    await addWorkout('new', '2027-01-19', saved.id)
    return { plan }
  }

  it('leaves no waiting session behind when the new plan is abandoned', async () => {
    const { plan } = await seedWaitingPlan()
    const { default: abandon } = await import('../../server/api/plans/[id]/abandon.post')

    await (abandon as any)({ params: { id: plan.id } })

    expect(Object.keys(await calendar()).sort()).toEqual(['old, before the start', 'old, own'])
  })

  it('stays when a draft is abandoned', async () => {
    const { plan } = await seedWaitingPlan()
    await prisma.trainingPlan.update({ where: { id: plan.id }, data: { status: 'DRAFT' } })
    const { default: abandon } = await import('../../server/api/plans/[id]/abandon.post')

    await (abandon as any)({ params: { id: plan.id } })

    expect(await calendar()).toHaveProperty(['old, waiting'])
  })

  it('makes room for a saved block that moves onto its days', async () => {
    const { plan } = await seedWaitingPlan()
    const { default: remove } = await import('../../server/api/plans/[id]/blocks/[blockId].delete')

    await (remove as any)({ params: { id: plan.id, blockId: plan.blocks[0]!.id } })

    expect(await calendar()).toEqual({
      'old, before the start': '2027-01-06',
      'old, own': '2027-01-13',
      new: '2027-01-12'
    })
  })

  it('is gone from a week of the new plan that is set to 0 hours', async () => {
    const { plan } = await seedWaitingPlan()
    const week = plan.blocks[0]!.weeks[0]!

    await saveWeekOff(userId, week, plan.id, async () => undefined)

    expect(await calendar()).not.toHaveProperty(['old, waiting'])
    expect(await calendar()).toHaveProperty(['old, own'])
  })

  it('is cleared at once only on days that no block still has to fill', async () => {
    const plan = await seedPlan([1, 2, 1], {}, '2027-01-11')
    await prisma.trainingWeek.updateMany({
      where: { blockId: plan.blocks[1]!.id },
      data: { explanation: 'Weekly progression.' }
    })

    const ranges = await prisma.$transaction((tx) =>
      findDaysToClear(tx, plan.id, day('2027-01-04'))
    )

    expect(ranges.map(({ from, to }) => [iso(from), to && iso(to)])).toEqual([
      ['2027-01-04', '2027-01-10'],
      ['2027-01-18', '2027-01-31'],
      ['2027-02-08', undefined]
    ])
  })
})

describe('a session that the athlete is having adjusted (CW-1552)', () => {
  const adjust = async (title: string, date: string, weekId: string, run: object = {}) => {
    const workout = await addWorkout(title, date, weekId)
    await prisma.workoutStructureGenerationRun.create({
      data: {
        plannedWorkoutId: workout.id,
        userId,
        generationRevision: 1,
        idempotencyKey: `adjust-${title}`,
        mode: 'adjust',
        source: 'api',
        status: 'RUNNING',
        ...run
      }
    })
  }
  const seed = async () => {
    const plan = await seedPlan([1, 1])
    const week = plan.blocks[1]!.weeks[0]!
    await addWorkout('open', '2027-01-11', week.id)
    await adjust('running', '2027-01-12', week.id)
    await adjust('finished', '2027-01-13', week.id, { status: 'COMPLETED' })
    await adjust('timed out', '2027-01-14', week.id, { createdAt: day('2027-01-01') })
    await adjust('generated', '2027-01-15', week.id, { mode: 'generate' })
    return { plan, week }
  }
  const left = () =>
    prisma.plannedWorkout.findMany({
      where: { userId },
      select: { title: true, managedBy: true, trainingWeekId: true }
    })
  const own = [{ title: 'running', managedBy: 'USER', trainingWeekId: null }]

  it('stays as their own when its week is set to 0 hours', async () => {
    const { plan, week } = await seed()
    await saveWeekOff(userId, week, plan.id, async () => undefined)
    expect(await left()).toEqual(own)
  })

  it('stays when the plan ends, and is not counted as deleted', async () => {
    const { plan } = await seed()
    const { deletedWorkouts } = await prisma.$transaction((tx) =>
      clearFuturePlanWorkouts(tx, userId, plan.id, day('2027-01-02'))
    )
    expect(deletedWorkouts).toBe(4)
    expect(await left()).toEqual(own)
  })

  it('stays when its block is removed', async () => {
    const { plan } = await seed()
    const [{ id, name, type, primaryFocus, durationWeeks }] = plan.blocks as [any]
    await planService.replanStructure(userId, plan.id, [
      { id, name, type, primaryFocus, durationWeeks, order: 1 }
    ])
    expect(await left()).toEqual(own)
  })

  it('stays when the athlete clears the schedule ahead', async () => {
    await seed()
    await ((await import('../../server/api/plans/workouts/future.delete')).default as any)({})
    expect((await left()).map(({ title }) => title)).toEqual(['running'])
  })

  it('is no orphan of a plan that has ended', async () => {
    const { plan } = await seed()
    await prisma.trainingPlan.update({ where: { id: plan.id }, data: { status: 'ARCHIVED' } })
    await ((await import('../../server/api/plans/workouts/orphaned.delete')).default as any)({})
    expect((await left()).map(({ title }) => title)).toEqual(['running'])
  })

  it('is no orphan of a replaced plan either, while the next one has not started (CW-1562)', async () => {
    const { plan } = await seed()
    await prisma.trainingPlan.update({ where: { id: plan.id }, data: { status: 'ARCHIVED' } })
    const before = (await left()).map(({ title }) => title)
    await seedPlan([2], {}, '2027-03-01')
    await ((await import('../../server/api/plans/workouts/orphaned.delete')).default as any)({})
    expect((await left()).map(({ title }) => title)).toEqual(before)
  })

  it('goes with a template, which is on no calendar', async () => {
    const { plan, week } = await seed()
    await prisma.trainingPlan.update({ where: { id: plan.id }, data: { isTemplate: true } })
    await prisma.$transaction((tx) => removeGeneratedPlannedWorkouts(tx, userId, [week.id]))
    expect(await left()).toEqual([])
  })
})

describe('a changed week (CW-1516)', () => {
  it('loses its open generated sessions when it is set to 0 hours', async () => {
    vi.setSystemTime(new Date('2027-01-06T12:00:00Z'))
    const plan = await seedPlan([2])
    const [week, next] = plan.blocks[0]!.weeks
    await addWorkout('past', '2027-01-05', week!.id)
    await addWorkout('open', '2027-01-07', week!.id)
    await addWorkout('done', '2027-01-06', week!.id, { completed: true })
    await addWorkout('skipped', '2027-01-08', week!.id, { completionStatus: 'SKIPPED' })
    await addWorkout('edited', '2027-01-09', week!.id, { managedBy: 'USER' })
    await addWorkout('next week', '2027-01-12', next!.id)
    await addWeeklyPlan('2027-01-04', plan.id)

    await saveWeekOff(userId, week!, plan.id, (tx) =>
      tx.trainingWeek.update({
        where: { id: week!.id },
        data: { volumeTargetMinutes: 0, tssTarget: 0 }
      })
    )

    expect(Object.keys(await calendar()).sort()).toEqual([
      'done',
      'edited',
      'next week',
      'past',
      'skipped'
    ])
    expect(await weeklyStatuses()).toEqual(['ARCHIVED'])
  })

  it('gets the targets of a recovery week, unless the athlete typed its targets', async () => {
    const plan = await seedPlan([3], { weeklyVolumeMinutes: 300 })
    const [week, typed] = plan.blocks[0]!.weeks
    await prisma.trainingWeek.update({
      where: { id: typed!.id },
      data: { volumeTargetMinutes: 260, tssTarget: 190 }
    })

    expect(await recoveryTargets(week!, plan.id, true)).toEqual({
      volumeTargetMinutes: 180,
      tssTarget: 150
    })
    expect(await recoveryTargets(typed!, plan.id, true)).toEqual({})
    expect(await recoveryTargets(week!, plan.id, false)).toEqual({})
  })
})

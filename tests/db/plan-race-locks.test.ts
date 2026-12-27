import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import { updateEventForUser } from '../../server/utils/event-service'
import { availabilityRepository } from '../../server/utils/repositories/availabilityRepository'
import { planService } from '../../server/utils/services/planService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/auth-guard', () => ({ requireAuth: async () => ({ id: userId }) }))
vi.mock('../../server/utils/nutrition/refresh-stored-fueling', () => ({
  findPlannedWorkoutDates: vi.fn(async () => []),
  refreshStoredFuelingPlans: vi.fn()
}))

const userId = 'plan-race-locks'
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any) => event.id)
vi.stubGlobal('readBody', async () => ({}))
const day = (value: string) => new Date(`${value}T00:00:00Z`)

/** Starts the changes one after the other while `hold` keeps its locks, until each one waits. */
async function whileHeld(
  hold: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ...changes: Array<() => Promise<unknown>>
) {
  const running: Promise<unknown>[] = []
  await prisma.$transaction(async (tx) => {
    await hold(tx)
    for (const change of changes) {
      const started = change()
      started.catch(() => {})
      running.push(started)
      await vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
          SELECT count(DISTINCT pid)::int AS waiting FROM pg_locks WHERE NOT granted`
        expect(row!.waiting).toBeGreaterThanOrEqual(running.length)
      })
    }
  })
  await Promise.all(running)
}

const week = (start: string, end: string) => ({
  create: {
    weekNumber: 1,
    startDate: day(start),
    endDate: day(end),
    volumeTargetMinutes: 300,
    tssTarget: 300
  }
})

/** Two blocks of a week each, for a race in the second one. */
async function seedPlan(goalId?: string) {
  const block = { type: 'BASE', primaryFocus: 'AEROBIC_ENDURANCE', durationWeeks: 1 }
  return prisma.trainingPlan.create({
    data: {
      userId,
      goalId,
      status: 'ACTIVE',
      startDate: day('2099-07-06'),
      targetDate: day('2099-07-20'),
      blocks: {
        create: [
          {
            ...block,
            order: 1,
            name: 'One',
            startDate: day('2099-07-06'),
            weeks: week('2099-07-06', '2099-07-12')
          },
          {
            ...block,
            order: 2,
            name: 'Two',
            startDate: day('2099-07-13'),
            weeks: week('2099-07-13', '2099-07-19')
          }
        ]
      }
    },
    include: { blocks: { orderBy: { order: 'asc' }, include: { weeks: true } } }
  })
}
type Plan = Awaited<ReturnType<typeof seedPlan>>

const extendFirstBlock = (plan: Plan) =>
  planService.replanStructure(
    userId,
    plan.id,
    plan.blocks.map(({ id, name, type, primaryFocus, order }) => ({
      id,
      name,
      type,
      primaryFocus,
      order,
      durationWeeks: order === 1 ? 2 : 1
    }))
  )

const seedGoal = (...races: Prisma.EventCreateWithoutGoalsInput[]) =>
  prisma.goal.create({
    data: {
      userId,
      type: 'EVENT',
      title: 'Season',
      targetDate: day('2099-07-20'),
      events: { create: races }
    }
  })
const user = { connect: { id: userId } }
const holdGoal = (tx: Prisma.TransactionClient) =>
  tx.$queryRaw`SELECT "id" FROM "Goal" WHERE "userId" = ${userId} FOR UPDATE`
const deadline = async () => (await prisma.goal.findFirstOrThrow({ where: { userId } })).targetDate

beforeEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: { id: userId, email: `${userId}@example.test`, timezone: 'UTC' }
  })
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

it('moves a race and the blocks of its plan at the same time without a deadlock', async () => {
  const goal = await seedGoal({
    id: 'locks-race',
    user,
    title: 'Race',
    source: 'intervals',
    externalId: '900',
    date: day('2099-07-20')
  })
  const plan = await seedPlan(goal.id)
  await prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: '900',
      title: 'Race',
      date: day('2099-07-20'),
      category: 'RACE_A',
      trainingWeekId: plan.blocks[1]!.weeks[0]!.id
    }
  })

  await whileHeld(
    holdGoal,
    () => updateEventForUser(userId, 'locks-race', { date: day('2099-07-19') }),
    () => extendFirstBlock(plan)
  )

  // The race stays on the day it was moved to, although the weeks of its block moved on
  expect(await deadline()).toEqual(day('2099-07-19'))
  expect(await prisma.plannedWorkout.findFirst({ where: { userId } })).toMatchObject({
    date: day('2099-07-19')
  })
})

it('moves a race while its plan is abandoned without a deadlock', async () => {
  const { default: abandon } = await import('../../server/api/plans/[id]/abandon.post')
  const goal = await seedGoal({
    id: 'locks-race',
    user,
    title: 'Race',
    source: 'intervals',
    externalId: '900',
    date: day('2099-07-19')
  })
  await prisma.goal.update({ where: { id: goal.id }, data: { targetDate: day('2099-07-19') } })
  const plan = await seedPlan(goal.id)
  await prisma.trainingPlan.update({
    where: { id: plan.id },
    data: { targetDate: day('2099-07-19') }
  })
  await prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: '900',
      title: 'Race',
      date: day('2099-07-19'),
      category: 'RACE_A',
      trainingWeekId: plan.blocks[1]!.weeks[0]!.id
    }
  })

  await whileHeld(
    holdGoal,
    () => updateEventForUser(userId, 'locks-race', { date: day('2099-07-18') }),
    () => (abandon as any)({ id: plan.id })
  )

  expect(await prisma.plannedWorkout.findFirst({ where: { userId } })).toMatchObject({
    date: day('2099-07-18'),
    trainingWeekId: null
  })
  expect((await prisma.trainingPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe(
    'ABANDONED'
  )
})

it('ends a goal on its latest race when two of them move at the same time', async () => {
  await seedGoal(
    { id: 'locks-a', user, title: 'A', date: day('2099-07-10') },
    { id: 'locks-b', user, title: 'B', date: day('2099-07-20') }
  )

  await whileHeld(
    holdGoal,
    () => updateEventForUser(userId, 'locks-a', { date: day('2099-07-30') }),
    () => updateEventForUser(userId, 'locks-b', { date: day('2099-07-25') })
  )

  expect(await deadline()).toEqual(day('2099-07-30'))
})

it('leaves a workout on its day that is completed while the plan moves', async () => {
  const plan = await seedPlan()
  const { id } = await prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: 'locks-ride',
      title: 'Ride',
      date: day('2099-07-14'),
      trainingWeekId: plan.blocks[1]!.weeks[0]!.id
    }
  })

  await whileHeld(
    (tx) =>
      tx.plannedWorkout.update({
        where: { id },
        data: { completed: true, completionStatus: 'COMPLETED' }
      }),
    () => extendFirstBlock(plan)
  )

  expect((await prisma.plannedWorkout.findUniqueOrThrow({ where: { id } })).date).toEqual(
    day('2099-07-14')
  )
})

it('keeps a day saved for the first time while another tab saves its own', async () => {
  const rest = (dayOfWeek: number) => ({ dayOfWeek, slots: [], isNew: true })

  await whileHeld(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      await tx.trainingAvailability.createMany({
        data: [
          { userId, dayOfWeek: 1, morning: true },
          { userId, dayOfWeek: 2 }
        ]
      })
    },
    () => availabilityRepository.updateDays(userId, [{ dayOfWeek: 2, evening: true }, rest(1)])
  )

  expect(await availabilityRepository.getFullSchedule(userId)).toMatchObject([
    { dayOfWeek: 1, morning: true },
    { dayOfWeek: 2, evening: true }
  ])
})

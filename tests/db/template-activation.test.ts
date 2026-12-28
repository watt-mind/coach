import { createError } from 'h3'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/auth-guard', () => ({ requireAuth: async () => ({ id: userId }) }))
vi.mock('../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: userId } })
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any) => event.context.params.id)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', createError)

const userId = 'template-activation'
const activate = (await import('../../server/api/plans/[id]/activate.post')).default as any
const saveTemplate = (await import('../../server/api/plans/[id]/save-template.post')).default as any
const request = (id: string, body: object) => ({ context: { params: { id } }, body })
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)

const clear = () => prisma.user.deleteMany({ where: { id: userId } })
beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'template-activation@example.test' } })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

const seedPlan = (activityTypes?: string[]) =>
  prisma.trainingPlan.create({
    data: {
      userId,
      status: 'COMPLETED',
      recoveryRhythm: 3,
      activityTypes,
      blocks: {
        create: {
          order: 1,
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          durationWeeks: 1,
          startDate: new Date('2026-01-05'),
          weeks: {
            create: {
              weekNumber: 1,
              startDate: new Date('2026-01-05'),
              endDate: new Date('2026-01-11'),
              volumeTargetMinutes: 60,
              tssTarget: 50,
              workouts: {
                create: {
                  userId,
                  externalId: 'template-activation-run',
                  date: new Date('2026-01-05'),
                  title: 'Run',
                  type: 'Run',
                  startTime: '18:30',
                  fuelingStrategy: 'TRAIN_LOW'
                }
              }
            }
          }
        }
      }
    }
  })

it('starts a saved plan once for a repeated request (CW-1505)', async () => {
  const plan = await seedPlan(['Run'])
  const { templateId } = await saveTemplate(request(plan.id, { name: 'Template' }))
  const activationId = crypto.randomUUID()
  const start = () => activate(request(templateId, { startDate: yesterday, activationId }))

  const results = await Promise.all([start(), start()])
  results.push(await start())

  expect(results).toEqual(Array(3).fill({ success: true, planId: activationId }))
  const plans = await prisma.trainingPlan.findMany({
    where: { userId, isTemplate: false, id: { not: plan.id } },
    include: { blocks: { include: { weeks: { include: { workouts: true } } } } }
  })
  expect(plans).toHaveLength(1)
  expect(plans[0]).toMatchObject({ status: 'ACTIVE', activityTypes: ['Run'], recoveryRhythm: 3 })
  expect(plans[0]!.blocks[0]!.weeks[0]!.workouts).toMatchObject([
    { startTime: '18:30', fuelingStrategy: 'TRAIN_LOW' }
  ])

  // On purpose, with a new id
  const again = await activate(
    request(templateId, { startDate: yesterday, activationId: crypto.randomUUID() })
  )
  expect(again.planId).not.toBe(activationId)
  expect(
    await prisma.trainingPlan.findUnique({ where: { id: activationId }, select: { status: true } })
  ).not.toEqual({ status: 'ACTIVE' })

  // A late repeat of the first request starts nothing and says so
  await expect(start()).rejects.toMatchObject({ statusCode: 409 })
  expect(
    await prisma.trainingPlan.findMany({
      where: { userId, isTemplate: false, status: 'ACTIVE' },
      select: { id: true }
    })
  ).toEqual([{ id: again.planId }])
})

it('takes the sports of a template without any from its sessions (CW-1505)', async () => {
  const plan = await seedPlan()
  const { templateId } = await saveTemplate(request(plan.id, { name: 'Template' }))
  const { planId } = await activate(request(templateId, { startDate: yesterday }))
  expect(await prisma.trainingPlan.findUnique({ where: { id: planId } })).toMatchObject({
    activityTypes: ['Run']
  })
})

it('starts no session before one of the evening before has ended (CW-1552)', async () => {
  const day = (offset: number) => {
    const now = new Date(new Date().toISOString().slice(0, 10))
    return new Date(now.getTime() + offset * 86_400_000)
  }
  // The Monday after next, so that the replaced plan still has its Sunday
  const monday = 8 + ((7 - ((day(0).getUTCDay() + 6) % 7)) % 7)
  await prisma.user.update({
    where: { id: userId },
    data: { timezone: 'UTC', defaultWorkoutStartTime: '00:30' }
  })
  const replaced = await seedPlan(['Run'])
  const { templateId } = await saveTemplate(request(replaced.id, { name: 'Template' }))
  const session = { userId, type: 'Run', title: 'Run', fuelingStrategy: 'STANDARD' }
  const night = { ...session, startTime: '23:30', durationSec: 7200 }
  const block = await prisma.trainingBlock.findFirstOrThrow({
    where: { trainingPlanId: templateId },
    include: { weeks: true }
  })
  await prisma.trainingBlock.update({ where: { id: block.id }, data: { durationWeeks: 2 } })
  await prisma.plannedWorkout.deleteMany({ where: { trainingWeekId: block.weeks[0]!.id } })
  const { id: _id, createdAt: _created, updatedAt: _updated, ...week } = block.weeks[0]!
  const second = await prisma.trainingWeek.create({ data: { ...week, weekNumber: 2 } as any })
  const add = (externalId: string, trainingWeekId: string, dayIndex: number, data: object) =>
    prisma.plannedWorkout.create({
      data: { ...session, externalId, trainingWeekId, dayIndex, date: new Date(0), ...data }
    })
  await add('first-monday', block.weeks[0]!.id, 1, { durationSec: 3600 })
  await add('first-sunday', block.weeks[0]!.id, 0, night)
  await add('second-monday', second.id, 1, { durationSec: 3600 })
  // Its plan is replaced from Monday on, but this one stays.
  const oldWeek = await prisma.trainingWeek.findFirstOrThrow({
    where: { block: { trainingPlanId: replaced.id } }
  })
  await prisma.trainingPlan.update({ where: { id: replaced.id }, data: { status: 'ACTIVE' } })
  await prisma.plannedWorkout.create({
    data: { ...night, externalId: 'old', trainingWeekId: oldWeek.id, date: day(monday - 1) }
  })

  const { planId } = await activate(
    request(templateId, { startDate: day(monday).toISOString().slice(0, 10) })
  )

  const workouts = await prisma.plannedWorkout.findMany({
    where: { trainingWeek: { block: { trainingPlanId: planId } } },
    orderBy: { date: 'asc' },
    select: { date: true, startTime: true }
  })
  expect(workouts).toEqual([
    { date: day(monday), startTime: '01:30' },
    { date: day(monday + 6), startTime: '23:30' },
    { date: day(monday + 7), startTime: '01:30' }
  ])
})

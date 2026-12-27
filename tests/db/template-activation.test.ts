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
const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10)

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
  const start = () => activate(request(templateId, { startDate: lastWeek, activationId }))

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
    request(templateId, { startDate: lastWeek, activationId: crypto.randomUUID() })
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
  const { planId } = await activate(request(templateId, { startDate: lastWeek }))
  expect(await prisma.trainingPlan.findUnique({ where: { id: planId } })).toMatchObject({
    activityTypes: ['Run']
  })
})

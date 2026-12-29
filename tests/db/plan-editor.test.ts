import { createError } from 'h3'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { getServerSession } from '../../server/utils/session'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any) => event.id)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', createError)

const userId = 'plan-editor-user'
const id = 'plan-editor'
const DAY_MS = 24 * 60 * 60 * 1000
const today = new Date(new Date().toISOString().slice(0, 10))
const inDays = (days: number) => new Date(today.getTime() + days * DAY_MS)
const daysAhead = (date: Date) => (date.getTime() - today.getTime()) / DAY_MS
const clear = async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
}

/** Three blocks: one that has begun, one of two weeks, and one after a free week. */
beforeEach(async () => {
  await clear()
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
  await prisma.user.create({ data: { id: userId, email: 'plan-editor@example.test' } })
  await prisma.integration.create({
    data: { userId, provider: 'intervals', accessToken: 'token', externalUserId: 'i1' }
  })
  await prisma.trainingPlan.create({
    data: { id, userId, status: 'ACTIVE', startDate: inDays(-10), targetDate: inDays(38) }
  })
  const block = (name: string, order: number, starts: number[]) =>
    prisma.trainingBlock.create({
      data: {
        id: name,
        trainingPlanId: id,
        order,
        name,
        type: 'BASE',
        primaryFocus: 'AEROBIC_ENDURANCE',
        startDate: inDays(starts[0]!),
        durationWeeks: starts.length,
        weeks: {
          create: starts.map((days, index) => ({
            id: `${name}-${index + 1}`,
            weekNumber: index + 1,
            startDate: inDays(days),
            endDate: inDays(days + 6),
            volumeTargetMinutes: 300,
            tssTarget: 250
          }))
        }
      }
    })
  await block('begun', 1, [-10, -3])
  await block('middle', 2, [4, 11])
  await block('last', 3, [25, 32])
  const session = (title: string, days: number, trainingWeekId: string, values: object = {}) => ({
    id: title,
    userId,
    title,
    trainingWeekId,
    externalId: `local-${title}`,
    date: inDays(days),
    type: 'Ride',
    durationSec: 3600,
    managedBy: 'COACH_WATTS',
    ...values
  })
  await prisma.plannedWorkout.createMany({
    data: [
      session('this week', 2, 'begun-2'),
      session('generated', 5, 'middle-1'),
      session('published', 6, 'middle-1', { externalId: '301' }),
      session('skipped', 6, 'middle-1', { completionStatus: 'SKIPPED' }),
      session('done', 5, 'middle-1', { completed: true }),
      session('own', 12, 'middle-2', { managedBy: 'USER' }),
      session('race', 13, 'middle-2', { externalId: '302' }),
      session('added in the editor', 14, 'middle-2', { externalId: `tmpl_${id}_abc` }),
      session('later', 26, 'last-1')
    ]
  })
  await prisma.event.create({
    data: {
      userId,
      source: 'intervals',
      externalId: '302',
      title: 'race',
      type: 'Ride',
      date: inDays(13)
    }
  })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

const save = async (body: any) =>
  ((await import('../../server/api/library/plans/[id]/architect.patch')).default as any)({
    id,
    body
  })
const load = async () => {
  const handler = (await import('../../server/api/library/plans/[id]/architect.get')).default as any
  const { revision, blocks, recoveryRhythm } = structuredClone(await handler({ id }))
  return { revision, blocks, recoveryRhythm, sendsNullLoads: true }
}
const calendar = async () =>
  Object.fromEntries(
    (await prisma.plannedWorkout.findMany({ where: { userId } })).map(({ title, date }) => [
      title,
      daysAhead(date)
    ])
  )
const weekStarts = async () =>
  (
    await prisma.trainingWeek.findMany({
      where: { block: { trainingPlanId: id } },
      orderBy: { startDate: 'asc' }
    })
  ).map(({ startDate }) => daysAhead(startDate))

it('moves nothing when only a name changes', async () => {
  const before = await calendar()
  const plan = await load()
  plan.blocks[2].name = 'Peak'
  await save(plan)
  expect(await calendar()).toEqual(before)
  expect(await weekStarts()).toEqual([-10, -3, 4, 11, 25, 32])
  expect(await prisma.plannedWorkout.count({ where: { userId, modifiedLocally: true } })).toBe(0)
  expect(await prisma.syncQueue.count({ where: { userId } })).toBe(0)
})

it('removes only the generated open sessions of a removed block', async () => {
  const plan = await load()
  plan.blocks.splice(1, 1)
  const { revision } = await save(plan)
  const after = {
    'this week': 2,
    done: 5,
    own: 12,
    race: 13,
    'added in the editor': 14,
    // The free week in front of its block stays
    later: 12
  }
  expect(await calendar()).toEqual(after)
  expect(await weekStarts()).toEqual([-10, -3, 11, 18])
  expect(
    (await prisma.syncQueue.findMany({ where: { userId } })).map((entry: any) => [
      entry.operation,
      entry.payload?.externalId
    ])
  ).toEqual([['DELETE', '301']])

  // Its answer got lost, and later an older tab saves
  expect(await save(plan)).toMatchObject({ revision })
  await save(await load())
  expect(await calendar()).toEqual(after)
  await expect(save({ ...plan, name: 'Other' })).rejects.toMatchObject({ statusCode: 409 })
})

it('recognizes a repeated save whose weeks the recovery rhythm adjusted', async () => {
  const plan = await load()
  plan.blocks[2].weeks.push({
    id: 'temp-week',
    weekNumber: 3,
    volumeTargetMinutes: 240,
    tssTarget: 150,
    workouts: []
  })
  plan.blocks[2].durationWeeks = 3
  const first = await save(plan)
  const adjusted = { isRecovery: true, volumeTargetMinutes: 144, tssTarget: 120 }
  expect(first.adjustedWeeks).toEqual({ [first.idMap['temp-week']]: adjusted })
  expect(await save(plan)).toEqual(first)

  const changed = { ...(await load()), recoveryRhythm: 3 }
  const answer = await save(changed)
  expect(Object.keys(answer.adjustedWeeks).length).toBeGreaterThan(0)
  expect(await save(changed)).toEqual(answer)
})

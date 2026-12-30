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
  return {
    revision,
    blocks,
    recoveryRhythm,
    sendsNullLoads: true,
    removedWorkoutIds: [] as string[]
  }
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
  const [{ weeks }] = plan.blocks.splice(1, 1)
  // Whatever a page names here, only open generated sessions go.
  const removedGeneratedIds = weeks.flatMap((week: any) => week.workouts.map(({ id }: any) => id))
  Object.assign(plan, { removedGeneratedIds })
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

it('lets a page from before the release remove what holds no session (CW-1633)', async () => {
  const { removedWorkoutIds: _none, ...older } = await load()
  await prisma.plannedWorkout.updateMany({
    where: { trainingWeek: { blockId: 'last' } },
    data: { trainingWeekId: null }
  })
  const { revision, blocks } = await load()
  blocks.pop()
  blocks[1].name = 'Build'
  await save({ ...older, revision, blocks })
  expect(await prisma.trainingBlock.findMany({ orderBy: { order: 'asc' } })).toMatchObject([
    { name: 'begun' },
    { name: 'Build' }
  ])
})

it('opens a skipped session only when the athlete moves it, not with its week (CW-1633)', async () => {
  const skipped = { trainingWeekId: 'last-1', completionStatus: 'SKIPPED' }
  await prisma.plannedWorkout.update({ where: { id: 'later' }, data: skipped })
  await prisma.plannedWorkout.updateMany({
    where: { id: { in: ['done', 'own'] } },
    data: { trainingWeekId: 'last-1', date: inDays(27) }
  })
  await prisma.workout.create({
    data: {
      userId,
      externalId: 'ridden',
      source: 'manual',
      title: 'Ridden',
      type: 'Ride',
      date: inDays(27),
      durationSec: 3600,
      plannedWorkoutId: 'own'
    }
  })
  const waiting = { userId, entityType: 'planned_workout', entityId: 'later', operation: 'CREATE' }
  await prisma.syncQueue.create({
    data: { ...waiting, status: 'PENDING', attempts: 3, payload: {} }
  })
  const later = async () => {
    const { date, completionStatus } = await prisma.plannedWorkout.findUniqueOrThrow({
      where: { id: 'later' }
    })
    const { attempts } = await prisma.syncQueue.findFirstOrThrow({ where: waiting })
    return { day: daysAhead(date), completionStatus, attempts }
  }

  const plan = await load()
  plan.blocks.splice(1, 1)
  await save(plan)
  expect(await later()).toEqual({ day: 12, completionStatus: 'SKIPPED', attempts: 3 })
  // One marked as done and one with an activity stay on their day.
  expect(await calendar()).toMatchObject({ done: 27, own: 27 })

  const moved = await load()
  const session = moved.blocks
    .flatMap((block: any) => block.weeks.flatMap((week: any) => week.workouts))
    .find((workout: any) => workout.id === 'later')
  session.dayIndex = (session.dayIndex + 1) % 7
  await save(moved)
  expect(await later()).toMatchObject({ completionStatus: 'PENDING', attempts: 0 })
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

it('keeps every session that a save leaves out without naming it (CW-1630)', async () => {
  const before = await calendar()
  const week = (plan: any, blockIndex: number) => plan.blocks[blockIndex].weeks[0]
  // The athlete moved the sessions of a week to a new block and removed that block.
  const moved = await load()
  week(moved, 1).workouts = []
  await save(moved)
  expect(await calendar()).toEqual(before)
  expect(await prisma.plannedWorkout.count({ where: { userId, trainingWeekId: null } })).toBe(0)

  // They follow their week when a new one comes in front of it.
  const shifted = await load()
  week(shifted, 2).workouts = []
  shifted.blocks[1].weeks.push({
    ...week(shifted, 1),
    id: 'temp-week',
    weekNumber: 3,
    workouts: []
  })
  shifted.blocks[1].durationWeeks = 3
  await save(shifted)
  expect(await calendar()).toEqual(before)

  // A removed block whose sessions no question was about
  const removed = await load()
  removed.blocks.splice(1, 1)
  await save(removed)
  expect(Object.keys(await calendar()).sort()).toEqual(Object.keys(before).sort())

  // One that the athlete removed goes, whatever it is.
  const named = await load()
  week(named, 1).workouts = []
  await save({ ...named, removedWorkoutIds: ['later'] })
  expect(Object.keys(await calendar())).not.toContain('later')
})

it('lets a page that names no removals remove nothing (CW-1630)', async () => {
  const { removedWorkoutIds: _none, ...older } = await load()
  older.blocks[2].weeks[0].workouts = []
  await expect(save(older)).rejects.toMatchObject({ statusCode: 409 })
  expect(Object.keys(await calendar())).toContain('later')
})

it('ends the generated week of a week off, with the sessions that were confirmed (CW-1630)', async () => {
  const days = { weekStartDate: inDays(4), weekEndDate: inDays(10) }
  await prisma.weeklyTrainingPlan.create({
    data: {
      userId,
      ...days,
      daysPlanned: 7,
      status: 'ACTIVE',
      planJson: { trainingPlanId: id }
    }
  })
  const plan = await load()
  const [week] = plan.blocks[1].weeks
  Object.assign(week, { volumeTargetMinutes: 0, tssTarget: 0 })
  const leaving = ['generated', 'published']
  week.workouts = week.workouts.filter((workout: any) => !leaving.includes(workout.id))
  const { generated: _generated, published: _published, ...left } = await calendar()
  await save({ ...plan, removedGeneratedIds: leaving })
  expect(await calendar()).toEqual(left)
  expect(await weekStarts()).toEqual([-10, -3, 4, 11, 25, 32])
  expect(await prisma.weeklyTrainingPlan.count({ where: { userId, status: 'ACTIVE' } })).toBe(0)
})

it('takes a changed recovery status for no sign of a repeated save (CW-1630)', async () => {
  const older = await load()
  Object.assign(older.blocks[2].weeks[0], { volumeTargetMinutes: 420, tssTarget: 350 })
  const change = { isRecovery: true, volumeTargetMinutes: 180, tssTarget: 150 }
  await prisma.trainingWeek.update({ where: { id: 'last-1' }, data: change })
  await expect(save(older)).rejects.toMatchObject({ statusCode: 409 })

  // Nor is an earlier request a repeat once the plan was changed again
  const plan = { ...(await load()), recoveryRhythm: 3 }
  const answer = await save(plan)
  expect(await save(plan)).toEqual(answer)
  await prisma.trainingWeek.update({ where: { id: 'last-2' }, data: { volumeTargetMinutes: 77 } })
  await expect(save(plan)).rejects.toMatchObject({ statusCode: 409 })
})

it('recognizes a repeated save whose request leaves out what stays (CW-1630)', async () => {
  const plan = await load()
  const weeks = plan.blocks.flatMap((block: any) => block.weeks)
  // Sessions that no list names, a race that the page took for a generated session, and a session
  // that the athlete removed
  for (const week of weeks) week.workouts = []
  Object.assign(weeks[4], { volumeTargetMinutes: 420 })
  const lists = { removedGeneratedIds: ['race'], removedWorkoutIds: ['later'] }
  const request = { ...plan, ...lists, recoveryRhythm: 3 }
  const answer = await save(request)
  expect(await calendar()).toHaveProperty('race')
  expect(await calendar()).not.toHaveProperty('later')
  expect(await save(request)).toEqual(answer)
  expect(await prisma.auditLog.count({ where: { userId } })).toBe(0)

  const later = await load()
  await expect(
    save({
      ...later,
      revision: request.revision,
      removedWorkoutIds: ['own'],
      blocks: request.blocks
    })
  ).rejects.toMatchObject({ statusCode: 409 })
})

it('puts a block that replaces all others in the weeks to come (CW-1630)', async () => {
  const plan = await load()
  const block = { ...plan.blocks[0], id: 'temp-block', durationWeeks: 1 }
  block.weeks = [{ ...block.weeks[0], id: 'temp-week', workouts: [] }]
  await save({ ...plan, blocks: [block] })
  // The plan began 10 days ago.
  expect(await weekStarts()).toEqual([4])
})

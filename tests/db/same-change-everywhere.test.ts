import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  createIntervalsEvent,
  deleteIntervalsPlannedWorkout,
  fetchIntervalsPlannedWorkouts
} from '../../server/utils/intervals'
import { processSyncQueueItem } from '../../server/utils/intervals-sync'
import {
  deletePlannedWorkoutForUser,
  updatePlannedWorkoutForUser
} from '../../server/utils/planned-workout-service'
import { deletePlannedWorkoutsAndQueueRemovals } from '../../server/utils/published-event-removal'
import { IntervalsService } from '../../server/utils/services/intervalsService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'same-change-user' }))
}))
vi.mock('../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createIntervalsEvent: vi.fn(),
  deleteIntervalsPlannedWorkout: vi.fn(),
  fetchIntervalsPlannedWorkouts: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (handler: any) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

const userId = 'same-change-user'
const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const remote = (date: string, fields: object = {}) =>
  ({
    id: 123,
    category: 'WORKOUT',
    type: 'Ride',
    name: 'Ride',
    description: '- 30m 60%\n- 30m 70%\n\n[CoachWatts]',
    start_date_local: `${date}T06:00:00`,
    moving_time: 3600,
    ...fields
  }) as any
const bulk = (event: any) => {
  vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue([event])
  return IntervalsService.syncPlannedWorkouts(userId, day('2027-01-01'), day('2027-02-28'))
}
const webhook = (event: any) =>
  IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', { events: [event] })
const imports = [
  ['bulk import', bulk],
  ['webhook', webhook]
] as const
const connect = () =>
  prisma.integration.create({ data: { userId, provider: 'intervals', accessToken: 'token' } })
const plan = () => prisma.plannedWorkout.findFirstOrThrow({ where: { userId } })
const queue = () => prisma.syncQueue.findMany({ where: { userId } })

beforeEach(async () => {
  vi.clearAllMocks()
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: { id: userId, email: 'same-change@example.test', ftp: 250, timezone: 'UTC' }
  })
  await connect()
})

afterAll(async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

describe.each(imports)('a session moved in Intervals.icu, seen by the %s', (_name, importEvent) => {
  const setup = async () => {
    const trainingPlan = await prisma.trainingPlan.create({
      data: {
        userId,
        startDate: day('2027-01-04'),
        targetDate: day('2027-01-17'),
        blocks: {
          create: {
            order: 1,
            name: 'Base',
            type: 'BASE',
            primaryFocus: 'AEROBIC_ENDURANCE',
            startDate: day('2027-01-04'),
            durationWeeks: 2,
            weeks: {
              create: [1, 2].map((weekNumber) => ({
                weekNumber,
                startDate: day(weekNumber === 1 ? '2027-01-04' : '2027-01-11'),
                endDate: day(weekNumber === 1 ? '2027-01-10' : '2027-01-17'),
                volumeTargetMinutes: 300,
                tssTarget: 200
              }))
            }
          }
        }
      } as any,
      include: { blocks: { include: { weeks: { orderBy: { weekNumber: 'asc' } } } } }
    })
    const [first, second] = trainingPlan.blocks[0]!.weeks
    await bulk(remote('2027-01-10'))
    await prisma.plannedWorkout.updateMany({
      where: { userId },
      data: { trainingWeekId: first!.id, completionStatus: 'SKIPPED' }
    })
    return { first: first!, second: second! }
  }

  it('goes to the week of its new day and is planned again', async () => {
    const { second } = await setup()
    await importEvent(remote('2027-01-11'))
    expect(await plan()).toMatchObject({
      date: day('2027-01-11'),
      trainingWeekId: second.id,
      completionStatus: 'PENDING',
      managedBy: 'COACH_WATTS'
    })
  })

  it.each([
    ['published', true],
    ['imported again after its publication', false]
  ])('leaves the plan outside its weeks, as after a move here (%s)', async (_n, isPublished) => {
    await setup()
    const now = new Date()
    if (isPublished) {
      await prisma.plannedWorkout.updateMany({
        where: { userId },
        data: { lastSyncedAt: now, lastRemoteStructureSeenAt: now }
      })
    }
    const moved = remote('2027-01-20', { updated: new Date(+now + 300_000).toISOString() })
    await importEvent(moved)
    expect(await plan()).toMatchObject({
      date: day('2027-01-20'),
      trainingWeekId: null,
      completionStatus: 'PENDING',
      managedBy: 'USER'
    })
    const target = await prisma.plannedWorkoutPublishTarget.findFirstOrThrow({
      where: { plannedWorkout: { userId } }
    })
    expect(target).toMatchObject({ externalId: '123', createdByCoachWatts: true })

    // The next import finds nothing new.
    await importEvent(moved)
    expect(await plan()).toMatchObject({ trainingWeekId: null, managedBy: 'USER' })
  })

  it('is not moved by half when the move cannot be saved', async () => {
    const { first } = await setup()
    // The last write of a move out of the plan
    await prisma.$executeRaw`
      ALTER TABLE "PlannedWorkoutPublishTarget"
      ADD CONSTRAINT "refuse_target" CHECK ("externalId" <> '123')`
    try {
      await importEvent(remote('2027-01-20')).catch(() => {})
    } finally {
      await prisma.$executeRaw`
        ALTER TABLE "PlannedWorkoutPublishTarget" DROP CONSTRAINT "refuse_target"`
    }
    expect(await plan()).toMatchObject({
      date: day('2027-01-10'),
      trainingWeekId: first.id,
      completionStatus: 'SKIPPED',
      managedBy: 'COACH_WATTS'
    })
  })

  it('stays skipped in its week when only its name changes', async () => {
    const { first } = await setup()
    await importEvent(remote('2027-01-10', { name: 'Long ride' }))
    expect(await plan()).toMatchObject({
      title: 'Long ride',
      trainingWeekId: first.id,
      completionStatus: 'SKIPPED'
    })
  })
})

describe('an imported workout deleted here', () => {
  const own = (date: string, fields: object = {}) =>
    remote(date, { description: '- 30m 60%', ...fields })
  const deletions = [
    [
      'in the chat',
      async () => deletePlannedWorkoutForUser(userId, (await plan()).id, { publishedOnly: true })
    ],
    [
      'with others',
      () =>
        prisma.$transaction((tx) =>
          deletePlannedWorkoutsAndQueueRemovals(tx, userId, {}, { hideImported: true })
        )
    ]
  ] as const

  it.each(deletions.flatMap((d) => imports.map((i) => [d[0], i[0], d[1], i[1]] as const)))(
    '%s stays in Intervals.icu and does not come back with the %s',
    async (_deletion, _import, remove, importEvent) => {
      await bulk(own('2027-01-10'))
      await remove()
      await importEvent(own('2027-01-10'))
      await importEvent(own('2027-01-12', { name: 'Edited there' }))

      expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
      expect(deleteIntervalsPlannedWorkout).not.toHaveBeenCalled()
      expect(await queue()).toEqual([
        expect.objectContaining({ operation: 'HIDE', status: 'COMPLETED' })
      ])
      // Another event of the athlete is imported as before.
      await importEvent(own('2027-01-10', { id: 124 }))
      expect(await plan()).toMatchObject({ externalId: '124' })
    }
  )

  it.each(deletions)('%s comes back with its race, which is still planned', async (_n, remove) => {
    const race = own('2027-01-10', { category: 'RACE_A' })
    await bulk(race)
    await remove()
    await bulk(race)
    expect(await plan()).toMatchObject({ externalId: '123' })
  })
})

it('published workouts deleted together without a connection go after the next one', async () => {
  await bulk(remote('2027-01-10'))
  await prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: '200',
      managedBy: 'USER',
      title: 'Imported',
      date: day('2027-01-11')
    } as any
  })
  await prisma.integration.deleteMany({ where: { userId } })
  await prisma.$transaction((tx) =>
    deletePlannedWorkoutsAndQueueRemovals(tx, userId, {}, { includeImported: true })
  )
  // Only the event that Coach Watts published is removed. The imported one is left out from now on.
  expect((await queue()).map(({ operation, payload }) => [operation, payload]).sort()).toEqual([
    ['DELETE', { externalId: '123' }],
    ['HIDE', { externalId: '200' }]
  ])
  const removals = async () => (await queue()).filter(({ operation }) => operation === 'DELETE')
  for (const item of await removals()) await processSyncQueueItem(item)

  await connect()
  await bulk(remote('2027-01-11', { id: 200, description: '- 30m 60%' }))
  await bulk(remote('2027-01-10'))
  expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  for (const item of await removals()) await processSyncQueueItem(item)
  expect(vi.mocked(deleteIntervalsPlannedWorkout).mock.calls.map(([, id]) => id)).toEqual(['123'])
})

describe('a published workout deleted without a connection, then one without the import (CW-1538)', () => {
  const reconnect = (externalUserId?: string) =>
    prisma.integration.create({
      data: {
        userId,
        provider: 'intervals',
        accessToken: 'token',
        externalUserId,
        settings: { importPlannedWorkouts: false }
      }
    })
  const remove = async () => {
    await bulk(remote('2027-01-10', { athlete_id: 'i1' }))
    await prisma.integration.deleteMany({ where: { userId } })
    await prisma.$transaction((tx) => deletePlannedWorkoutsAndQueueRemovals(tx, userId, {}))
    for (const item of await queue()) await processSyncQueueItem(item)
    expect(await queue()).toMatchObject([{ status: 'FAILED', payload: { athleteId: 'i1' } }])
  }
  const sync = async () => {
    await bulk(remote('2027-01-10'))
    for (const item of await queue()) {
      if (item.status === 'PENDING') await processSyncQueueItem(item)
    }
    return (await queue()).map(({ status }) => status)
  }

  it.each([undefined, 'i1', '1'])('is removed there from account %s', async (account) => {
    await remove()
    await reconnect(account)
    expect(await sync()).toEqual(['COMPLETED'])
    expect(deleteIntervalsPlannedWorkout).toHaveBeenCalledExactlyOnceWith(expect.anything(), '123')
  })

  it('waits while another account is connected', async () => {
    await remove()
    await reconnect('i2')
    expect(await sync()).toEqual(['FAILED'])
    expect(deleteIntervalsPlannedWorkout).not.toHaveBeenCalled()
  })

  it('is left alone when it failed for another reason', async () => {
    await remove()
    await prisma.syncQueue.updateMany({ where: { userId }, data: { error: 'Status 403' } })
    await reconnect('i1')
    expect(await sync()).toEqual(['FAILED'])
  })
})

describe('steps and a load saved together', () => {
  const steps = (value: number) => ({
    steps: [{ type: 'Active', durationSeconds: 3600, power: { value, units: '%' } }]
  })
  beforeEach(async () => {
    await prisma.integration.deleteMany({ where: { userId } })
    await prisma.plannedWorkout.create({
      data: {
        userId,
        externalId: 'adhoc-1',
        title: 'Ride',
        type: 'Ride',
        date: day('2027-01-10'),
        durationSec: 3600,
        tss: 50,
        structuredWorkout: { ...steps(0.6), isLoadHandSet: true }
      } as any
    })
  })
  const save = async (body: object) => {
    await updatePlannedWorkoutForUser(userId, (await plan()).id, body)
    return plan()
  }

  it('keep the entered load, also after later steps', async () => {
    const saved = await save({ structuredWorkout: steps(0.7), tss: 80 })
    expect(saved.tss).toBe(80)
    expect(saved.structuredWorkout).toMatchObject({ isLoadHandSet: true })
    expect((await save({ structuredWorkout: steps(0.8) })).tss).toBe(80)
  })

  it.each([
    ['the calculated load', 49],
    ['no load', null]
  ])('replace an entered load with %s without a mark', async (_name, tss) => {
    const saved = await save({ structuredWorkout: steps(0.7), tss })
    expect(saved.tss).toBe(49)
    expect(saved.structuredWorkout).not.toHaveProperty('isLoadHandSet')
  })
})

describe('a new race saved with a goal', () => {
  const eventData = { title: 'City race', date: '2027-06-01T00:00:00.000Z', type: 'Run' }
  const publishedRace = async () => {
    expect(createIntervalsEvent).toHaveBeenCalledTimes(1)
    expect(await prisma.event.findMany({ where: { userId } })).toEqual([
      expect.objectContaining({ title: 'City race', externalId: '900', syncStatus: 'SYNCED' })
    ])
  }
  beforeEach(() => {
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 900 } as any)
  })

  it('is published once when the goal is created, also when that is repeated', async () => {
    const { default: handler } = await import('../../server/api/goals/index.post')
    const id = '6f1d2b1e-52a4-4d8e-9a55-0c4a2f2f9b10'
    const body = { id, type: 'EVENT', title: 'City race', eventData }
    await (handler as any)({ body })
    await publishedRace()
    await (handler as any)({ body })
    expect(createIntervalsEvent).toHaveBeenCalledTimes(1)
    expect(await prisma.event.count({ where: { userId } })).toBe(1)
  })

  it('is published when a goal gets it, once the goal is saved', async () => {
    const { default: handler } = await import('../../server/api/goals/[id].patch')
    const goal = await prisma.goal.create({
      data: { userId, type: 'PERFORMANCE', title: 'Faster' } as any
    })
    vi.stubGlobal('getRouterParam', () => goal.id)
    vi.mocked(createIntervalsEvent).mockImplementation(async () => {
      expect(await prisma.event.count({ where: { goals: { some: { id: goal.id } } } })).toBe(1)
      return { id: 900 } as any
    })
    await (handler as any)({ context: { params: { id: goal.id } }, body: { eventData } })
    await publishedRace()
  })
})

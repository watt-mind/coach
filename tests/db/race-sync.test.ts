import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  createEventForUser,
  deleteEventForUser,
  updateEventForUser
} from '../../server/utils/event-service'
import {
  createIntervalsEvent,
  deleteIntervalsEvent,
  fetchIntervalsEvent,
  fetchIntervalsPlannedWorkouts,
  updateIntervalsEvent,
  updateIntervalsPlannedWorkout
} from '../../server/utils/intervals'
import { processSyncQueueItem } from '../../server/utils/intervals-sync'
import { movePlannedWorkoutForUser } from '../../server/utils/planned-workout-service'
import { IntervalsService } from '../../server/utils/services/intervalsService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/planned-workout-publish-lock', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withPlannedWorkoutPublishLock: (_id: string, run: () => Promise<unknown>) => run()
}))
vi.mock('../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createIntervalsEvent: vi.fn(),
  updateIntervalsEvent: vi.fn(),
  deleteIntervalsEvent: vi.fn(),
  updateIntervalsPlannedWorkout: vi.fn(),
  fetchIntervalsEvent: vi.fn(),
  fetchIntervalsPlannedWorkouts: vi.fn()
}))

const userId = 'race-sync-user'
const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const OLD = '2027-06-20'
const NEW = '2027-09-10'

const remote = (date: string, fields: object = {}) =>
  ({
    id: 123,
    category: 'RACE_A',
    type: 'Run',
    name: 'City run',
    description: '',
    start_date_local: `${date}T09:00:00`,
    ...fields
  }) as any

const sync = (from: string, to: string, events: any[]) => {
  vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue(events)
  return IntervalsService.syncPlannedWorkouts(userId, day(from), day(to))
}
const june = (events: any[]) => sync('2027-06-01', '2027-06-30', events)
const webhook = (events: any[], deleted: number[] = []) =>
  IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', {
    events,
    deleted_events: deleted
  })
const imports: [string, (date: string) => Promise<unknown>][] = [
  ['full sync', (date) => sync('2027-06-01', '2027-09-30', [remote(date)])],
  ['webhook', (date) => webhook([remote(date)])]
]

const race = () =>
  prisma.event.findFirstOrThrow({ where: { userId }, include: { goals: { select: { id: true } } } })
const workout = () => prisma.plannedWorkout.findFirstOrThrow({ where: { userId } })
const input = (event: any, fields: object = {}) => {
  const { title, date, priority, startTime, type, description } = event
  return { title, date, priority, startTime, type, description, ...fields }
}
const processQueue = async () => {
  const items = await prisma.syncQueue.findMany({
    where: { userId, status: 'PENDING' },
    orderBy: { createdAt: 'asc' }
  })
  for (const item of items) await processSyncQueueItem(item)
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.spyOn(IntervalsService, 'syncProfile').mockResolvedValue({} as any)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: {
      id: userId,
      email: 'race-sync@example.test',
      timezone: 'UTC',
      integrations: { create: { provider: 'intervals', accessToken: 'token' } }
    }
  })
  await june([remote(OLD)])
  await prisma.goal.create({
    data: {
      userId,
      type: 'EVENT',
      title: 'Race goal',
      targetDate: day(OLD),
      events: { connect: { id: (await race()).id } }
    }
  })
})

afterAll(async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
})

describe('an imported race moved on the calendar', () => {
  it('stays a race and takes its event and goal along', async () => {
    await movePlannedWorkoutForUser(userId, (await workout()).id, NEW)

    expect((await race()).date).toEqual(day(NEW))
    expect((await prisma.goal.findFirstOrThrow({ where: { userId } })).targetDate).toEqual(day(NEW))

    // Intervals.icu does not have the new day yet.
    await webhook([remote(OLD)])
    expect(await race()).toMatchObject({ date: day(NEW), priority: 'A' })

    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValue(remote(NEW))
    await processQueue()
    expect(vi.mocked(updateIntervalsPlannedWorkout).mock.calls[0]![2]).toMatchObject({
      category: 'RACE_A'
    })
    await webhook([remote(NEW)])
    expect(await race()).toMatchObject({ date: day(NEW), goals: [{}] })
  })
})

describe('an edit of a race that Intervals.icu does not have', () => {
  const editOffline = async () => {
    vi.mocked(updateIntervalsEvent).mockRejectedValue(new Error('offline'))
    const before = await race()
    await updateEventForUser(userId, before.id, input(before, { date: day(NEW), priority: 'B' }))
  }

  it.each(imports)('is kept by the %s and published later', async (_name, run) => {
    await editOffline()
    await run(OLD)
    expect(await race()).toMatchObject({ date: day(NEW), priority: 'B', syncStatus: 'PENDING' })
    expect((await workout()).date).toEqual(day(NEW))

    vi.mocked(updateIntervalsEvent).mockReset().mockResolvedValue(remote(NEW))
    await processQueue()
    expect(vi.mocked(updateIntervalsEvent).mock.calls[0]![2]).toMatchObject({
      date: day(NEW),
      priority: 'B'
    })
    expect((await race()).syncStatus).toBe('SYNCED')
  })

  it('is not deleted when the race is missing from its new month or deleted there', async () => {
    await editOffline()
    await sync('2027-09-01', '2027-09-30', [])
    await webhook([], [123])
    expect(await race()).toMatchObject({ date: day(NEW), goals: [{}] })
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(1)
    expect(fetchIntervalsEvent).not.toHaveBeenCalled()

    // The event is gone there, so the race gets a new one.
    vi.mocked(updateIntervalsEvent).mockRejectedValue(new Error('Intervals API error: 404'))
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 456 } as any)
    await processQueue()
    expect((await race()).externalId).toBe('456')
    expect((await workout()).externalId).toBe('456')
  })

  it('keeps the version that a form shows valid when it is published', async () => {
    vi.mocked(updateIntervalsEvent).mockResolvedValue(remote(NEW))
    const before = await race()
    const saved = await updateEventForUser(userId, before.id, input(before, { title: 'New' }))
    expect(saved.syncStatus).toBe('SYNCED')
    await webhook([remote(OLD, { name: 'New' })])
    expect((await race()).updatedAt).toEqual(saved.updatedAt)
  })
})

describe('an edit that nothing in the queue publishes any more', () => {
  const reconnect = () =>
    prisma.integration.create({ data: { userId, provider: 'intervals', accessToken: 'new' } })

  it('is published after Intervals.icu was disconnected and connected again', async () => {
    await prisma.integration.deleteMany({ where: { userId } })
    const before = await race()
    await updateEventForUser(userId, before.id, input(before, { date: day(NEW) }))
    await reconnect()

    await sync('2027-06-01', '2027-09-30', [remote(OLD)])
    expect(await race()).toMatchObject({ date: day(NEW), syncStatus: 'PENDING' })

    vi.mocked(updateIntervalsEvent).mockResolvedValue(remote(NEW))
    await processQueue()
    expect(vi.mocked(updateIntervalsEvent).mock.calls[0]![2]).toMatchObject({ date: day(NEW) })
    expect((await race()).syncStatus).toBe('SYNCED')
  })

  it('is tried again when its item failed while disconnected', async () => {
    vi.mocked(updateIntervalsEvent).mockRejectedValue(new Error('offline'))
    const before = await race()
    await updateEventForUser(userId, before.id, input(before, { date: day(NEW) }))
    await prisma.integration.deleteMany({ where: { userId } })
    await processQueue()
    await reconnect()

    await june([])
    expect(await prisma.syncQueue.count({ where: { userId, status: 'PENDING' } })).toBe(1)
  })

  it('is tried again a day after it failed for good, and queued only once', async () => {
    vi.mocked(updateIntervalsEvent).mockRejectedValue(new Error('offline'))
    const before = await race()
    await updateEventForUser(userId, before.id, input(before, { date: day(NEW) }))
    for (let attempt = 0; attempt < 3; attempt++) await processQueue()
    expect((await race()).syncStatus).toBe('FAILED')

    const pending = () => prisma.syncQueue.count({ where: { userId, status: 'PENDING' } })
    await june([])
    expect(await pending()).toBe(0)

    await prisma.syncQueue.updateMany({
      where: { userId },
      data: { updatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }
    })
    await june([])
    await june([])
    expect(await pending()).toBe(1)
  })
})

describe('a race and its workout changed at the same time', () => {
  it.each([
    ['saving', (event: any) => updateEventForUser(userId, event.id, input(event, { title: 'X' }))],
    ['deleting', (event: any) => deleteEventForUser(userId, event)]
  ])('waits for a move of the workout while %s the race', async (_name, change) => {
    vi.mocked(updateIntervalsEvent).mockResolvedValue(remote(OLD))
    const event = await race()
    let changed: Promise<unknown> | undefined
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "userId" = ${userId} FOR UPDATE`
      changed = change(event)
      changed.catch(() => {})
      await vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
          SELECT count(*) AS waiting FROM pg_locks WHERE NOT granted`
        expect(Number(row!.waiting)).toBeGreaterThan(0)
      })
      await tx.event.update({ where: { id: event.id }, data: { startTime: '10:00' } })
    })
    await changed
  })
})

describe('a race that is missing from a limited date window', () => {
  it('keeps its identity and goals when it moved', async () => {
    const before = await race()
    vi.mocked(fetchIntervalsEvent).mockResolvedValue(remote(NEW))
    await june([])
    expect(await race()).toMatchObject({ id: before.id, date: day(NEW), goals: [{}] })
    expect((await workout()).date).toEqual(day(NEW))
    expect(fetchIntervalsEvent).toHaveBeenCalledExactlyOnceWith(expect.anything(), '123')
  })

  it('stays when the answer is unclear and goes when it is gone', async () => {
    vi.mocked(fetchIntervalsEvent).mockRejectedValueOnce(new Error('Intervals API error: 503'))
    await june([])
    expect((await race()).date).toEqual(day(OLD))
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(1)

    vi.mocked(fetchIntervalsEvent).mockResolvedValueOnce(null)
    await june([])
    expect(await prisma.event.count({ where: { userId } })).toBe(0)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  })
})

describe('a deleted race', () => {
  it.each(imports)('is not restored by the %s before its removal arrived', async (_name, run) => {
    vi.mocked(deleteIntervalsEvent).mockRejectedValue(new Error('offline'))
    await deleteEventForUser(userId, await race())
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)

    await run(OLD)
    expect(await prisma.event.count({ where: { userId } })).toBe(0)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  })

  it.each(imports)('keeps a completed workout, but does not return by the %s', async (_n, run) => {
    await prisma.plannedWorkout.updateMany({ where: { userId }, data: { completed: true } })
    vi.mocked(deleteIntervalsEvent).mockRejectedValue(new Error('offline'))
    await deleteEventForUser(userId, await race())
    await run(OLD)
    expect(await prisma.event.count({ where: { userId } })).toBe(0)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(1)
  })
})

describe('saving events', () => {
  it('refuses an edit of an older version, and checks nothing without one', async () => {
    vi.mocked(updateIntervalsEvent).mockResolvedValue(remote(NEW))
    const before = await race()
    await updateEventForUser(userId, before.id, input(before, { date: day(NEW) }), before.updatedAt)

    const old = input(before, { description: 'Hilly' })
    await expect(
      updateEventForUser(userId, before.id, old, before.updatedAt)
    ).rejects.toMatchObject({ statusCode: 409 })
    expect((await race()).date).toEqual(day(NEW))
    expect((await workout()).date).toEqual(day(NEW))

    await updateEventForUser(userId, before.id, old)
    expect(await race()).toMatchObject({ date: day(OLD), description: 'Hilly' })
  })

  it('creates one event for a request that is sent again or twice at once', async () => {
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 777 } as any)
    vi.mocked(updateIntervalsEvent).mockResolvedValue({ id: 777 } as any)
    const id = '0b0f3f0e-5c57-4b52-9a59-0d6a7e6f1a11'
    const event = { title: 'Local race', date: day('2027-07-01'), priority: 'C' }
    await Promise.all([
      createEventForUser(userId, event, id),
      createEventForUser(userId, event, id)
    ])
    await createEventForUser(userId, { ...event, title: 'Renamed' }, id)

    const saved = await prisma.event.findMany({ where: { userId, source: 'intervals', id } })
    expect(saved).toMatchObject([{ title: 'Renamed', syncStatus: 'SYNCED', externalId: '777' }])
    expect(await prisma.event.count({ where: { userId } })).toBe(2)
  })

  it('refuses the id of an event of another athlete', async () => {
    const id = '0b0f3f0e-5c57-4b52-9a59-0d6a7e6f1a12'
    const other = 'race-sync-other'
    await prisma.user.deleteMany({ where: { id: other } })
    await prisma.user.create({
      data: {
        id: other,
        email: 'race-sync-other@example.test',
        events: { create: { id, title: 'Theirs', date: day(OLD), isPublic: true } }
      }
    })
    try {
      const event = { title: 'Mine', date: day(NEW) }
      await expect(createEventForUser(userId, event, id)).rejects.toThrow('Not authorized')
      expect(await prisma.event.findUnique({ where: { id } })).toMatchObject({
        userId: other,
        title: 'Theirs',
        date: day(OLD)
      })
    } finally {
      await prisma.user.deleteMany({ where: { id: other } })
    }
  })

  it('saves nothing when the goal deadline cannot follow', async () => {
    const before = await race()
    await prisma.$executeRawUnsafe(
      `CREATE FUNCTION refuse_goal() RETURNS trigger AS $$ BEGIN RAISE 'refused'; END $$ LANGUAGE plpgsql`
    )
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER refuse_goal BEFORE UPDATE ON "Goal" FOR EACH ROW EXECUTE FUNCTION refuse_goal()`
    )
    try {
      await expect(
        updateEventForUser(userId, before.id, input(before, { date: day(NEW) }))
      ).rejects.toThrow()
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER refuse_goal ON "Goal"`)
      await prisma.$executeRawUnsafe(`DROP FUNCTION refuse_goal()`)
    }
    expect((await race()).date).toEqual(day(OLD))
    expect((await workout()).date).toEqual(day(OLD))
    expect(updateIntervalsEvent).not.toHaveBeenCalled()
  })

  it('publishes a race from before the connection when it is edited', async () => {
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 888 } as any)
    const local = await prisma.event.create({
      data: { userId, title: 'Local', date: day('2027-07-01'), syncStatus: 'LOCAL_ONLY' }
    })
    expect(await updateEventForUser(userId, local.id, input(local))).toMatchObject({
      externalId: '888',
      source: 'intervals',
      syncStatus: 'SYNCED'
    })
  })

  it('keeps a race from the public catalog local', async () => {
    const joined = await prisma.event.create({
      data: { userId, title: 'Joined', date: day('2027-07-01'), source: 'public', externalId: 'x' }
    })
    expect((await updateEventForUser(userId, joined.id, input(joined))).syncStatus).toBe(
      'LOCAL_ONLY'
    )
    expect(createIntervalsEvent).not.toHaveBeenCalled()
  })
})

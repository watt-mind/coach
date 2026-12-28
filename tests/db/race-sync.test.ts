import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  createEventForUser,
  deleteEventForUser,
  updateEventForUser
} from '../../server/utils/event-service'
import { applyGoalRaceType } from '../../server/utils/goal-race-type'
import {
  createIntervalsEvent,
  createIntervalsPlannedWorkout,
  deleteIntervalsEvent,
  deleteIntervalsPlannedWorkout,
  fetchIntervalsEvent,
  fetchIntervalsPlannedWorkouts,
  updateIntervalsEvent,
  updateIntervalsPlannedWorkout
} from '../../server/utils/intervals'
import { NO_INTEGRATION_ERROR, processSyncQueueItem } from '../../server/utils/intervals-sync'
import {
  deletePlannedWorkoutForUser,
  movePlannedWorkoutForUser,
  updatePlannedWorkoutForUser
} from '../../server/utils/planned-workout-service'
import { publishPlannedWorkoutToIntervals } from '../../server/utils/planned-workout-intervals-publish'
import { calendarNoteRepository } from '../../server/utils/repositories/calendarNoteRepository'
import { HIDDEN_RACE } from '../../server/utils/hidden-race'
import { eventRepository } from '../../server/utils/repositories/eventRepository'
import { IntervalsService } from '../../server/utils/services/intervalsService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/planned-workout-publish-lock', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withPlannedWorkoutPublishLock: (_id: string, run: () => Promise<unknown>) => run()
}))
vi.mock('../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createIntervalsEvent: vi.fn(),
  createIntervalsPlannedWorkout: vi.fn(),
  updateIntervalsEvent: vi.fn(),
  deleteIntervalsEvent: vi.fn(),
  deleteIntervalsPlannedWorkout: vi.fn(),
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

describe('a race that is created again on Intervals.icu', () => {
  const missing = new Error('Intervals API error: 404')

  it('keeps its event and goals when its workout is published', async () => {
    const before = await race()
    vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(missing)
    vi.mocked(createIntervalsPlannedWorkout).mockResolvedValue(remote(NEW, { id: 456 }))
    await movePlannedWorkoutForUser(userId, (await workout()).id, NEW)
    await processQueue()
    expect((await workout()).externalId).toBe('456')

    await sync('2027-06-01', '2027-09-30', [remote(NEW, { id: 456 })])
    expect(await race()).toMatchObject({ id: before.id, externalId: '456', goals: [{}] })
    expect(await prisma.event.count({ where: { userId } })).toBe(1)
  })

  it('is updated, not created once more, when its workout is published after it', async () => {
    const steps = [{ type: 'Active', durationSeconds: 600, heartRate: { value: 0.8 } }]
    const { id: plannedWorkoutId } = await workout()
    await prisma.plannedWorkout.update({
      where: { id: plannedWorkoutId },
      data: { structuredWorkout: { schemaVersion: 1, steps } }
    })
    await prisma.plannedWorkoutPublishTarget.create({
      data: { plannedWorkoutId, provider: 'intervals', externalId: '123' }
    })
    vi.mocked(updateIntervalsEvent).mockRejectedValue(missing)
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 456 } as any)
    const before = await race()
    await updateEventForUser(userId, before.id, input(before, { title: 'New' }))
    expect(await race()).toMatchObject({ externalId: '456', syncStatus: 'SYNCED' })

    vi.mocked(updateIntervalsPlannedWorkout).mockResolvedValue(remote(OLD, { id: 456 }))
    expect(await publishPlannedWorkoutToIntervals(userId, plannedWorkoutId)).toMatchObject({
      success: true
    })
    expect(vi.mocked(updateIntervalsPlannedWorkout).mock.calls.map((call) => call[1])).toEqual([
      '456'
    ])
    expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
  })
})

describe('a race changed while an import runs', () => {
  const importDuring = async (change: () => Promise<unknown>) => {
    vi.mocked(updateIntervalsEvent).mockResolvedValue(remote(NEW))
    vi.mocked(fetchIntervalsPlannedWorkouts).mockImplementation(async () => {
      await change()
      return [remote(OLD)]
    })
    await IntervalsService.syncPlannedWorkouts(userId, day('2027-06-01'), day('2027-09-30'))
  }

  it('keeps an edit that was published meanwhile', async () => {
    const before = await race()
    await importDuring(() =>
      updateEventForUser(userId, before.id, input(before, { date: day(NEW) }))
    )
    expect(await race()).toMatchObject({ date: day(NEW), syncStatus: 'SYNCED' })
    expect((await workout()).date).toEqual(day(NEW))
    expect((await prisma.goal.findFirstOrThrow({ where: { userId } })).targetDate).toEqual(day(NEW))
  })

  // Between the import of its workout and of the race itself
  const changeBeforeRace = (change: () => Promise<unknown>) => {
    vi.mocked(updateIntervalsEvent).mockResolvedValue(remote(NEW))
    vi.spyOn(calendarNoteRepository, 'deleteExternal').mockImplementationOnce(async () => {
      await change()
      return undefined as any
    })
  }

  it.each(imports)('keeps an edit published just before the %s saves it', async (_name, run) => {
    const before = await race()
    changeBeforeRace(() => updateEventForUser(userId, before.id, input(before, { date: day(NEW) })))
    await run(OLD)
    expect(await race()).toMatchObject({ date: day(NEW), syncStatus: 'SYNCED' })
    expect((await workout()).date).toEqual(day(NEW))
  })

  it.each(imports)(
    'stays deleted when that happens just before the %s saves it',
    async (_, run) => {
      const before = await race()
      changeBeforeRace(() => deleteEventForUser(userId, before))
      await run(OLD)
      expect(await prisma.event.count({ where: { userId } })).toBe(0)
    }
  )

  it.each(imports)('leaves out a past race that was hidden here (%s, CW-1450)', async (_, run) => {
    const { id, externalId } = await race()
    await prisma.syncQueue.create({
      data: { ...HIDDEN_RACE, userId, entityId: id, payload: { id, externalId } }
    })
    await prisma.event.deleteMany({ where: { userId } })
    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    await run(OLD)
    expect(await prisma.event.count({ where: { userId } })).toBe(0)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  })

  it('stays deleted when that happens before a webhook reaches it (CW-1462)', async () => {
    const before = await race()
    vi.spyOn(calendarNoteRepository, 'findDeletedExternalIds').mockImplementationOnce(async () => {
      await deleteEventForUser(userId, before)
      return new Set()
    })
    await webhook([remote(OLD)])
    expect(await prisma.event.count({ where: { userId } })).toBe(0)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  })

  it('takes the last of several versions in one webhook', async () => {
    await webhook([remote(NEW), remote(NEW, { name: 'Renamed' })])
    expect(await race()).toMatchObject({ date: day(NEW), title: 'Renamed' })
  })

  it('does not bring a deleted race back', async () => {
    const before = await race()
    await importDuring(() => deleteEventForUser(userId, before))
    expect(await prisma.event.count({ where: { userId } })).toBe(0)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  })
})

describe('overlapping edits of the workout of a race', () => {
  it('leave the race and the workout the same', async () => {
    const { id } = await workout()
    await prisma.integration.updateMany({
      where: { userId },
      data: { settings: { importPlannedWorkouts: false } }
    })
    await Promise.all(
      ['A', 'B', 'City run', 'C', 'D'].map((title) =>
        updatePlannedWorkoutForUser(userId, id, { title })
      )
    )
    expect((await race()).title).toBe((await workout()).title)
  })

  it('compares with the saved workout, not with the one that was read before', async () => {
    const { id } = await workout()
    let changed: Promise<unknown> | undefined
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "id" = ${id} FOR UPDATE`
      changed = updatePlannedWorkoutForUser(userId, id, { title: 'City run' })
      changed.catch(() => {})
      await vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
          SELECT count(*) AS waiting FROM pg_locks WHERE NOT granted`
        expect(Number(row!.waiting)).toBeGreaterThan(0)
      })
      await tx.plannedWorkout.update({ where: { id }, data: { title: 'Between' } })
      await tx.event.updateMany({ where: { userId }, data: { title: 'Between' } })
    })
    await changed
    expect((await workout()).title).toBe('City run')
    expect((await race()).title).toBe('City run')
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

  it('is kept and published when an older version stored it as local only', async () => {
    await prisma.event.updateMany({
      where: { userId },
      data: { date: day(NEW), syncStatus: 'LOCAL_ONLY' }
    })
    await webhook([remote(OLD)])
    await sync('2027-06-01', '2027-09-30', [remote(OLD)])
    expect((await race()).date).toEqual(day(NEW))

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

describe('something deleted while Intervals.icu is disconnected', () => {
  it.each([
    ['race', async () => deleteEventForUser(userId, await race())],
    ['workout', async () => deletePlannedWorkoutForUser(userId, (await workout()).id)]
  ])('does not return, and a deleted %s is removed there later', async (deleted, remove) => {
    if (deleted === 'workout') await prisma.event.deleteMany({ where: { userId } })
    await prisma.integration.deleteMany({ where: { userId } })
    await remove()
    await processQueue()
    await prisma.integration.create({ data: { userId, provider: 'intervals', accessToken: 'new' } })

    await webhook([remote(OLD)])
    await june([remote(OLD)])
    expect(await prisma.event.count({ where: { userId } })).toBe(0)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)

    await processQueue()
    const removal = deleted === 'race' ? deleteIntervalsEvent : deleteIntervalsPlannedWorkout
    expect(removal).toHaveBeenCalledExactlyOnceWith(expect.anything(), '123')
  })
})

describe('a removal that failed long ago without a connection', () => {
  const failedRemoval = (entityType: string) =>
    prisma.syncQueue.create({
      data: {
        userId,
        entityType,
        entityId: 'gone',
        operation: 'DELETE',
        payload: { externalId: '123' },
        status: 'FAILED',
        attempts: 1,
        error: NO_INTEGRATION_ERROR
      }
    })

  it.each(['planned_workout', 'racing_event'])(
    'does not delete a %s that is on the calendar again',
    async (entityType) => {
      await failedRemoval(entityType)
      await june([remote(OLD)])
      await processQueue()
      expect(deleteIntervalsEvent).not.toHaveBeenCalled()
      expect(deleteIntervalsPlannedWorkout).not.toHaveBeenCalled()
      expect((await prisma.syncQueue.findFirstOrThrow({ where: { userId } })).status).toBe(
        'SUPERSEDED'
      )
    }
  )

  it('is still sent for a race whose completed workout stayed', async () => {
    await prisma.event.deleteMany({ where: { userId } })
    await prisma.plannedWorkout.updateMany({ where: { userId }, data: { completed: true } })
    await failedRemoval('racing_event')
    await june([remote(OLD)])
    await processQueue()
    expect(deleteIntervalsEvent).toHaveBeenCalledExactlyOnceWith(expect.anything(), '123')
  })
})

describe('an imported note deleted here', () => {
  it('stays deleted when an import writes it at the same time', async () => {
    const note = { id: 77, category: 'SICK', name: 'Flu', start_date_local: `${OLD}T00:00:00` }
    await june([remote(OLD), note])
    const upsert = calendarNoteRepository.upsert
    vi.spyOn(calendarNoteRepository, 'upsert').mockImplementationOnce(async (...args) => {
      await prisma.$transaction(async (tx) => {
        await calendarNoteRepository.rememberDeletion(tx, userId, {})
        await tx.calendarNote.deleteMany({ where: { userId } })
      })
      return upsert(...args)
    })
    await june([remote(OLD), note])
    expect(await prisma.calendarNote.count({ where: { userId } })).toBe(0)
  })

  it.each(imports)('is not restored by the %s, and stays on Intervals.icu', async (_name, run) => {
    const note = { id: 77, category: 'SICK', name: 'Flu', start_date_local: `${OLD}T00:00:00` }
    await june([remote(OLD), note])
    expect(await prisma.calendarNote.count({ where: { userId } })).toBe(1)

    await prisma.$transaction(async (tx) => {
      await calendarNoteRepository.rememberDeletion(tx, userId, {})
      await tx.calendarNote.deleteMany({ where: { userId } })
    })
    await june([remote(OLD), note])
    await webhook([note])
    await run(OLD)
    expect(await prisma.calendarNote.count({ where: { userId } })).toBe(0)
    await processQueue()
    expect(deleteIntervalsEvent).not.toHaveBeenCalled()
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

  it('keeps a later edit when the creation is sent again', async () => {
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 777 } as any)
    vi.mocked(updateIntervalsEvent).mockResolvedValue({ id: 777 } as any)
    const id = '0b0f3f0e-5c57-4b52-9a59-0d6a7e6f1a13'
    const event = { title: 'City run', date: day('2027-07-01'), priority: 'C', goalIds: [] }
    await createEventForUser(userId, event, id)
    await updateEventForUser(userId, id, { title: 'City marathon' })

    await expect(createEventForUser(userId, event, id)).rejects.toMatchObject({ statusCode: 409 })
    // The answer to the edit itself may be repeated.
    await createEventForUser(userId, { ...event, title: 'City marathon' }, id)
    expect((await prisma.event.findUniqueOrThrow({ where: { id } })).title).toBe('City marathon')
  })

  it('repeats a creation without goals after a goal was linked', async () => {
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 777 } as any)
    const id = '0b0f3f0e-5c57-4b52-9a59-0d6a7e6f1a14'
    const event = { title: 'City run', date: day('2027-07-01'), priority: 'C' }
    await createEventForUser(userId, event, id)
    const { id: goalId } = await prisma.goal.findFirstOrThrow({ where: { userId } })
    await new Promise((resolve) => setTimeout(resolve, 2))
    await eventRepository.markGoalsChanged([id], userId)
    await prisma.goal.update({ where: { id: goalId }, data: { events: { connect: { id } } } })

    expect(await createEventForUser(userId, event, id)).toMatchObject({ id })
    expect(
      await prisma.event.findUniqueOrThrow({ where: { id }, include: { goals: true } })
    ).toMatchObject({ goals: [{ id: goalId }] })
  })

  it('refuses a form that does not know of a goal linked since', async () => {
    const before = await race()
    await new Promise((resolve) => setTimeout(resolve, 2))
    await eventRepository.markGoalsChanged([before.id], userId)
    await expect(
      updateEventForUser(userId, before.id, input(before, { goalIds: [] }), before.updatedAt)
    ).rejects.toMatchObject({ statusCode: 409 })
    expect((await race()).goals).toHaveLength(1)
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

describe('the goal of an imported race (CW-1451)', () => {
  it('changes the workout along with the sport of the race', async () => {
    vi.mocked(updateIntervalsEvent).mockResolvedValue(remote(OLD))
    const { id } = await race()
    await applyGoalRaceType({
      userId,
      raceType: 'Gran Fondo',
      isChosen: true,
      linkedEventIds: [id]
    })
    expect(await race()).toMatchObject({ type: 'Ride', subType: 'Gran Fondo' })
    expect((await workout()).type).toBe('Ride')
    expect(updateIntervalsEvent).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['follows the next race when it was the day of the deleted one', OLD, NEW],
    ['stays when the athlete chose another day', '2027-12-31', '2027-12-31']
  ])('has a deadline that %s (CW-1462, CW-1516)', async (_name, deadline, kept) => {
    const goal = await prisma.goal.findFirstOrThrow({ where: { userId } })
    await prisma.goal.update({ where: { id: goal.id }, data: { targetDate: day(deadline) } })
    await deleteEventForUser(userId, await race())
    vi.mocked(createIntervalsEvent).mockResolvedValue({ id: 456 } as any)
    await createEventForUser(userId, { title: 'Next', date: day(NEW), goalIds: [goal.id] })
    expect((await prisma.goal.findFirstOrThrow({ where: { userId } })).targetDate).toEqual(
      day(kept)
    )
  })
})

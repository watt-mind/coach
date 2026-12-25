import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  createIntervalsPlannedWorkout,
  fetchIntervalsPlannedWorkouts,
  fetchIntervalsWellness,
  normalizeIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout
} from '../../server/utils/intervals'
import { persistIntervalsPlannedWorkoutImport } from '../../server/utils/canonical-planned-workout-write'
import { processSyncQueueItem } from '../../server/utils/intervals-sync'
import { computeStructuredWorkoutHash } from '../../server/utils/planned-workout-structure-sync'
import { updatePlannedWorkoutForUser } from '../../server/utils/planned-workout-service'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { getServerSession } from '../../server/utils/session'
import { WorkoutParser } from '../../server/utils/workout-parser'
import { createZoneProfileSnapshot } from '../../shared/structured-workout-contract'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.mock('../../server/utils/planned-workout-publish-lock', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withPlannedWorkoutPublishLock: (_id: string, run: () => Promise<unknown>) => run()
}))
vi.mock('../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createIntervalsPlannedWorkout: vi.fn(),
  updateIntervalsPlannedWorkout: vi.fn(),
  fetchIntervalsPlannedWorkouts: vi.fn(),
  fetchIntervalsWellness: vi.fn()
}))

const userId = 'intervals-lifecycle-user'
const EVENT_ID = 123
const today = new Date(new Date().toISOString().slice(0, 10))

/** The calendar on Intervals.icu. Its steps are only what its parser reads from the text. */
const calendar = new Map<number, any>()
const change = (id: number, fields: any) => {
  const event = { ...calendar.get(id), id, ...fields, updated: new Date().toISOString() }
  event.workout_doc = {
    steps: WorkoutParser.parseIntervalsICU(event.description || '', { workoutType: event.type })
  }
  calendar.set(id, event)
  return structuredClone(event)
}
const published = (data: any) => ({
  category: 'WORKOUT',
  type: data.type,
  name: data.title,
  description: data.workout_doc || data.description,
  start_date_local: `${data.date.toISOString().slice(0, 10)}T06:00:00`,
  moving_time: data.durationSec
})
const online = () => {
  vi.mocked(updateIntervalsPlannedWorkout).mockImplementation(async (_integration, id, data) => {
    if (!calendar.has(Number(id))) throw new Error('Intervals API error: 404 Not Found')
    return change(Number(id), published(data))
  })
}
const offline = () =>
  vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(new Error('offline'))

const bulk = () =>
  IntervalsService.syncPlannedWorkouts(
    userId,
    new Date(today.getTime() - 86400000),
    new Date(today.getTime() + 86400000)
  )
const webhook = (
  payload: any = { events: [...calendar.values()].map((e) => structuredClone(e)) }
) => IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', payload)
const imports = [
  ['bulk import', () => bulk()],
  ['webhook', () => webhook()]
] as const

const plan = () => prisma.plannedWorkout.findFirstOrThrow({ where: { userId } })
const save = (data: any) => prisma.plannedWorkout.updateMany({ where: { userId }, data })
const queue = () =>
  prisma.syncQueue.findMany({ where: { userId, status: 'PENDING' }, orderBy: { createdAt: 'asc' } })
const processQueue = async () => {
  for (const item of await queue()) await processSyncQueueItem(item)
}
const edit = async (body: any) => updatePlannedWorkoutForUser(userId, (await plan()).id, body)
const resolve = async (resolution: string) => {
  const { default: handler } = await import('../../server/api/workouts/planned/[id]/conflict.post')
  return (handler as any)({ id: (await plan()).id, body: { resolution } })
}
const durations = (structure: any) => structure.steps.map((step: any) => step.durationSeconds)

vi.stubGlobal('defineEventHandler', (handler: any) => handler)
vi.stubGlobal('getRouterParam', (event: any) => event.id)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
  calendar.clear()
  online()
  vi.mocked(createIntervalsPlannedWorkout).mockImplementation(async (_integration, data) =>
    change(900 + calendar.size, published(data))
  )
  vi.mocked(fetchIntervalsPlannedWorkouts).mockImplementation(async () =>
    [...calendar.values()].map((event) => structuredClone(event))
  )
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: {
      id: userId,
      email: 'intervals-lifecycle@example.test',
      ftp: 250,
      timezone: 'UTC',
      integrations: { create: { provider: 'intervals', accessToken: 'token' } }
    }
  })
  await prisma.sportSettings.create({
    data: {
      userId,
      name: 'Ride',
      types: ['Ride'],
      ftp: 250,
      powerZones: [{ min: 0, max: 200, name: 'Z1' }]
    }
  })
  change(EVENT_ID, {
    category: 'WORKOUT',
    type: 'Ride',
    name: 'Ride',
    description: '- 30m 60%\n- 30m 70%',
    start_date_local: `${today.toISOString().slice(0, 10)}T06:00:00`,
    moving_time: 3600
  })
  await bulk()
})

afterAll(async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

describe('a published edit', () => {
  it.each(imports)('is clean and keeps its steps after a %s', async (_name, run) => {
    const { structuredWorkout } = (await plan()) as any
    structuredWorkout.steps[0].description = 'Relaxed shoulders'
    await save({ structuredWorkout })
    await edit({ durationSec: 2400 })
    expect(await plan()).toMatchObject({ syncStatus: 'SYNCED', modifiedLocally: false })
    expect((await plan()).structuredWorkout).toMatchObject({ duration: 2400 })

    await run()
    await run()
    const imported = await plan()
    expect(imported).toMatchObject({ durationSec: 2400, syncConflict: false })
    expect(durations(imported.structuredWorkout)).toEqual([1200, 1200])
    expect((imported.structuredWorkout as any).steps[0].description).toBe('Relaxed shoulders')

    // A new day in Intervals.icu does not touch the steps, new text does.
    const tomorrow = new Date(today.getTime() + 86400000)
    change(EVENT_ID, { start_date_local: `${tomorrow.toISOString().slice(0, 10)}T06:00:00` })
    await run()
    const moved = await plan()
    expect(moved.date).toEqual(tomorrow)
    expect((moved.structuredWorkout as any).steps[0].description).toBe('Relaxed shoulders')

    change(EVENT_ID, { description: '- 50m 65%', moving_time: 3000 })
    await run()
    expect(await plan()).toMatchObject({ durationSec: 3000, syncConflict: false })
    expect(durations((await plan()).structuredWorkout)).toEqual([3000])
  })

  it.each(imports)('of an earlier release gets no conflict from a %s', async (_name, run) => {
    const imported = await plan()
    await edit({ durationSec: 2400 })
    const { structuredWorkout } = await plan()
    // What was saved before publications marked an edited workout as clean.
    await save({
      modifiedLocally: true,
      lastStructureEditSource: 'USER',
      lastStructurePublishedAt: null,
      rawJson: imported.rawJson as any,
      lastRemoteStructureSeenAt: imported.lastRemoteStructureSeenAt
    })
    await run()
    const clean = { modifiedLocally: false, syncConflict: false, durationSec: 2400 }
    expect(await plan()).toMatchObject({ ...clean, structuredWorkout })

    // The conflict that the earlier release saved for it goes, a real one stays.
    const { workout_doc: _doc, ...event } = calendar.get(EVENT_ID)
    const parsed = normalizeIntervalsPlannedWorkout(
      { ...event, workout_doc: structuredClone(_doc) },
      userId,
      createZoneProfileSnapshot(
        await prisma.sportSettings.findFirstOrThrow({ where: { userId, name: 'Ride' } })
      )
    ).structuredWorkout
    const conflict = { syncConflict: true, modifiedLocally: true }
    await save({ ...conflict, remoteStructureHash: 'another version' })
    await run()
    expect(await plan()).toMatchObject(conflict)
    await save({ ...conflict, remoteStructureHash: computeStructuredWorkoutHash(parsed) })
    await run()
    expect(await plan()).toMatchObject({ ...clean, structuredWorkout })
  })

  it('takes a change of the event that did not move its time of change', async () => {
    await edit({ durationSec: 2400 })
    calendar.get(EVENT_ID).name = 'Renamed'
    await bulk()
    expect(await plan()).toMatchObject({ title: 'Renamed', syncConflict: false })
  })

  it('stays unpublished when a newer edit was saved while it was sent', async () => {
    vi.mocked(updateIntervalsPlannedWorkout).mockImplementationOnce(async (_i, id, data) => {
      await save({ title: 'Newer', syncStatus: 'PENDING', modifiedLocally: true })
      return change(Number(id), published(data))
    })
    await edit({ title: 'Older' })
    expect(await plan()).toMatchObject({
      title: 'Newer',
      syncStatus: 'PENDING',
      modifiedLocally: true
    })
  })

  it('is not undone by an event from before the publication', async () => {
    const before = structuredClone(calendar.get(EVENT_ID))
    await new Promise((resolve) => setTimeout(resolve, 5))
    await edit({ title: 'Mine', durationSec: 2400 })
    await webhook({ events: [before] })
    expect(await plan()).toMatchObject({ title: 'Mine', durationSec: 2400, syncConflict: false })
  })
})

describe('an answer that is not as expected', () => {
  const note = 'Relaxed shoulders'
  const withNote = async () => {
    const { structuredWorkout } = (await plan()) as any
    structuredWorkout.steps[0].description = note
    await save({ structuredWorkout })
  }
  const noteLeft = async () => ((await plan()).structuredWorkout as any).steps[0].description
  /** Intervals.icu answers without some of the fields, in the calendar or to a publication. */
  const without = (event: any, fields: string[]) =>
    Object.fromEntries(Object.entries(event).filter(([key]) => !fields.includes(key)))
  const listWithout = (fields: string[]) =>
    vi
      .mocked(fetchIntervalsPlannedWorkouts)
      .mockImplementation(async () =>
        [...calendar.values()].map((event) => without(structuredClone(event), fields) as any)
      )
  const respondWithout = (fields: string[]) =>
    vi
      .mocked(updateIntervalsPlannedWorkout)
      .mockImplementation(
        async (_i, id, data) => without(change(Number(id), published(data)), fields) as any
      )
  const all = ['updated', 'workout_doc', 'start_date_local', 'description', 'name', 'moving_time']

  it.each([
    ['a response without a time of change', ['updated'], []],
    ['no time of change anywhere', ['updated'], ['updated']],
    ['a response with the id only', all, []],
    ['a response with the id only and no time of change', all, ['updated']],
    ['a list without steps', [], ['workout_doc']]
  ])('keeps the published steps after %s', async (_name, response, list) => {
    await withNote()
    respondWithout(response)
    listWithout(list)
    await edit({ durationSec: 2400 })
    await bulk()
    await bulk()
    expect(await plan()).toMatchObject({
      durationSec: 2400,
      syncConflict: false,
      syncStatus: 'SYNCED',
      modifiedLocally: false
    })
    expect(await noteLeft()).toBe(note)
    expect(updateIntervalsPlannedWorkout).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, null, '2026-12-25T10:00:00', 1766000000000, 'yesterday'])(
    'leaves new steps to the athlete when the time of change is %s',
    async (updated) => {
      await withNote()
      await edit({ title: 'Mine' })
      change(EVENT_ID, { description: '- 50m 65%', moving_time: 3000 })
      calendar.get(EVENT_ID).updated = updated
      await bulk()
      await bulk()
      const waiting = await plan()
      expect(waiting).toMatchObject({ syncConflict: true, durationSec: 3600 })
      expect(await noteLeft()).toBe(note)
      expect(durations(waiting.pendingRemoteStructuredWorkout)).toEqual([3000])
    }
  )

  it('takes a change by a clock that is behind', async () => {
    const shifted = (event: any, seconds: number) => {
      const updated = new Date(Date.now() + seconds * 1000).toISOString()
      calendar.get(event.id).updated = updated
      return { ...event, updated }
    }
    vi.mocked(updateIntervalsPlannedWorkout).mockImplementation(async (_i, id, data) =>
      shifted(change(Number(id), published(data)), -5)
    )
    await edit({ durationSec: 2400 })
    shifted(change(EVENT_ID, { description: '- 50m 65%', moving_time: 3000 }), -3)
    await bulk()
    expect(await plan()).toMatchObject({ durationSec: 3000, syncConflict: false })
    expect(durations((await plan()).structuredWorkout)).toEqual([3000])
  })

  it('keeps the steps of a publication from before by a clock that is ahead', async () => {
    const imported = await plan()
    await withNote()
    await edit({ title: 'Mine' })
    await save({
      rawJson: imported.rawJson as any,
      lastRemoteStructureSeenAt: imported.lastRemoteStructureSeenAt
    })
    calendar.get(EVENT_ID).updated = new Date(Date.now() + 5000).toISOString()
    await bulk()
    expect(await plan()).toMatchObject({ title: 'Mine', syncConflict: false })
    expect(await noteLeft()).toBe(note)
  })

  it('keeps the steps when a webhook left out the text', async () => {
    await withNote()
    await edit({ title: 'Mine' })
    const event = without(change(EVENT_ID, { name: 'Renamed' }), ['description', 'workout_doc'])
    await webhook({ events: [event] })
    await bulk()
    expect(await plan()).toMatchObject({ title: 'Renamed', syncConflict: false })
    expect(await noteLeft()).toBe(note)
  })

  it('takes new steps from the list when the webhook had only their text', async () => {
    await edit({ title: 'Mine' })
    const event = change(EVENT_ID, { description: '- 50m 65%', moving_time: 3000 })
    await webhook({ events: [without(event, ['workout_doc'])] })
    await bulk()
    expect(durations((await plan()).structuredWorkout)).toEqual([3000])
    await withNote()
    await bulk()
    expect(await noteLeft()).toBe(note)
  })

  it.each([403, 422])('stops trying after a %s', async (status) => {
    vi.mocked(updateIntervalsPlannedWorkout).mockRejectedValue(
      new Error(`Intervals API error: ${status} `)
    )
    await edit({ title: 'Mine', durationSec: 2400 })
    for (let run = 0; run < 5; run++) {
      await processQueue()
      await bulk()
    }
    expect(updateIntervalsPlannedWorkout).toHaveBeenCalledTimes(4)
    expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect(await plan()).toMatchObject({
      title: 'Mine',
      durationSec: 2400,
      syncStatus: 'FAILED',
      syncConflict: false
    })
    online()
    await edit({ title: 'Again' })
    expect(await plan()).toMatchObject({ syncStatus: 'SYNCED', modifiedLocally: false })
  })
})

describe('an import next to a publication', () => {
  it.each([
    ['published', online],
    ['saved', offline]
  ])('that read the workout before an edit was %s', async (_name, connection) => {
    const existingRecord = await plan()
    const sportSettings = await prisma.sportSettings.findFirstOrThrow({
      where: { userId, name: 'Ride' }
    })
    const normalizedPlanned = normalizeIntervalsPlannedWorkout(
      structuredClone(calendar.get(EVENT_ID)),
      userId,
      createZoneProfileSnapshot(sportSettings)
    )
    const persist = () =>
      persistIntervalsPlannedWorkoutImport(prisma, {
        userId,
        existingRecord,
        normalizedPlanned,
        sportSettings,
        seenAt: new Date()
      })
    connection()
    await new Promise((resolve) => setTimeout(resolve, 5))
    await edit({ title: 'Mine', durationSec: 2400 })
    const edited = await plan()
    await persist()
    const { title, structuredWorkout, syncStatus, durationSec } = edited
    expect(await plan()).toMatchObject({ title, structuredWorkout, syncStatus, durationSec })
    expect((await plan()).syncConflict).toBe(false)

    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    await persist()
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(0)
  })

  it.each(imports)('that sees the event before it is marked: %s', async (_name, run) => {
    vi.mocked(updateIntervalsPlannedWorkout).mockImplementationOnce(async (_i, id, data) => {
      const event = change(Number(id), published(data))
      await run()
      return event
    })
    await save({ startTime: null, description: '' })
    await edit({ durationSec: 2400 })
    expect(await plan()).toMatchObject({
      syncStatus: 'SYNCED',
      syncConflict: false,
      modifiedLocally: false
    })
  })

  it.each(imports)('that sees the event of an older edit: %s', async (_name, run) => {
    vi.mocked(updateIntervalsPlannedWorkout).mockImplementationOnce(async (_i, id, data) => {
      const event = change(Number(id), published(data))
      offline()
      await edit({ durationSec: 3000 })
      return event
    })
    await edit({ durationSec: 2400 })
    await run()
    expect(await plan()).toMatchObject({ syncConflict: false, durationSec: 3000 })
    online()
    await processQueue()
    expect(calendar.get(EVENT_ID).moving_time).toBe(3000)
    expect(await plan()).toMatchObject({ syncStatus: 'SYNCED', modifiedLocally: false })
  })

  it.each(imports)('that ended before it was marked: %s', async (_name, run) => {
    offline()
    await edit({ durationSec: 2400 })
    const { structuredWorkout } = (await plan()) as any
    structuredWorkout.steps[0].description = 'Relaxed shoulders'
    await save({ structuredWorkout })
    const sent = await plan()
    const { buildIntervalsSyncPayload } =
      await import('../../server/utils/planned-workout-sync-payload')
    change(EVENT_ID, published(await buildIntervalsSyncPayload(userId, sent)))
    await run()
    expect(await plan()).toMatchObject({ syncConflict: false, durationSec: 2400 })
    online()
    await processQueue()
    expect(await plan()).toMatchObject({ syncStatus: 'SYNCED', modifiedLocally: false })
  })
})

describe('an open conflict', () => {
  beforeEach(async () => {
    offline()
    await edit({ durationSec: 2700 })
    change(EVENT_ID, { description: '- 75m 65%', moving_time: 4500 })
    await bulk()
    expect(await plan()).toMatchObject({ syncConflict: true, durationSec: 2700 })
    online()
    vi.mocked(updateIntervalsPlannedWorkout).mockClear()
  })

  it('holds back queued publications and later edits', async () => {
    await processQueue()
    await edit({ title: 'New title' })
    await edit({ durationSec: 3000 })
    await processQueue()
    expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
    const waiting = await plan()
    expect(waiting).toMatchObject({ syncConflict: true, syncStatus: 'PENDING' })
    expect(durations(waiting.pendingRemoteStructuredWorkout)).toEqual([4500])
    for (const title of ['One', 'Two', 'Three']) await edit({ title })
    const items = await queue()
    expect(items.every((item) => item.attempts === 0)).toBe(true)
    expect(items).toHaveLength(1)
  })

  it('publishes the version here once the athlete keeps it', async () => {
    await processQueue()
    await resolve('keep_local')
    await processQueue()
    expect(calendar.get(EVENT_ID).moving_time).toBe(2700)
    expect(await plan()).toMatchObject({
      syncStatus: 'SYNCED',
      syncConflict: false,
      modifiedLocally: false
    })
    expect(await queue()).toEqual([])
    await bulk()
    expect(await plan()).toMatchObject({ syncConflict: false, durationSec: 2700 })
  })

  it('takes the duration of the accepted version', async () => {
    await resolve('accept_remote')
    await processQueue()
    const accepted = await plan()
    expect(accepted).toMatchObject({ durationSec: 4500, syncStatus: 'SYNCED', syncConflict: false })
    expect(durations(accepted.structuredWorkout)).toEqual([4500])
    expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
  })
})

describe('a deletion in Intervals.icu', () => {
  const deletions = [
    ['webhook', () => webhook({ deleted_events: [EVENT_ID] })],
    ['bulk import', () => bulk()]
  ] as const
  const cases = deletions.flatMap(([name, run]) =>
    (
      [
        ['an untouched workout', async () => {}, 0],
        ['a published edit', () => edit({ title: 'Mine' }), 0],
        ['a completed workout', () => save({ completed: true }), 1],
        ['a workout with a completed status', () => save({ completionStatus: 'COMPLETED' }), 1],
        [
          'a workout with a recording',
          async () =>
            prisma.workout.create({
              data: {
                userId,
                externalId: 'recording',
                source: 'strava',
                date: today,
                title: 'Ride',
                durationSec: 3600,
                plannedWorkoutId: (await plan()).id
              }
            }),
          1
        ],
        [
          'an edit that waits for publication',
          async () => {
            offline()
            await edit({ title: 'Mine' })
          },
          1
        ],
        ['an edit made without synchronization', () => save({ modifiedLocally: true }), 1],
        ['an open conflict', () => save({ syncConflict: true }), 1]
      ] as [string, () => Promise<unknown>, number][]
    ).map(([state, prepare, left]) => ({ name, run, state, prepare, left }))
  )

  it.each(cases)('by $name leaves $left of $state', async ({ run, prepare, left }) => {
    await prepare()
    calendar.clear()
    await run()
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(left)
  })

  it('lets a kept edit be published as a new event', async () => {
    offline()
    await edit({ title: 'Mine' })
    calendar.clear()
    await webhook({ deleted_events: [EVENT_ID] })
    online()
    await processQueue()
    expect([...calendar.values()].map((event) => event.name)).toEqual(['Mine'])
    expect(await plan()).toMatchObject({ externalId: '900', syncStatus: 'SYNCED' })
  })
})

it.each(imports)('drops the exercises when a gym session became a run (%s)', async (_name, run) => {
  await save({
    type: 'WeightTraining',
    structuredWorkout: { steps: [], exercises: [{ name: 'Squat', sets: 5, reps: '5' }] }
  })
  change(EVENT_ID, { type: 'Run', description: '- 30m 70% Pace', moving_time: 1800 })
  await run()
  const imported = await plan()
  expect(imported).toMatchObject({ type: 'Run', durationSec: 1800 })
  expect((imported.structuredWorkout as any).exercises ?? []).toEqual([])
  expect(durations(imported.structuredWorkout)).toEqual([1800])
})

describe.each([undefined, 'HRV4TRAINING'])('readiness with scale %s', (readinessScale) => {
  const raw = [8, 80, 70, null, 9, 75, 7, 72]
  const records = raw.map((readiness, index) => ({
    id: new Date(today.getTime() - (raw.length - 1 - index) * 86400000).toISOString().slice(0, 10),
    readiness
  }))
  const stored = async () =>
    (await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map(
      ({ readiness, recoveryScore }) => [readiness, recoveryScore]
    )
  const importAll = () =>
    IntervalsService.syncWellness(userId, new Date(records[0]!.id), new Date(records.at(-1)!.id))

  it('is the same after a second import, and when the days arrive one by one', async () => {
    await prisma.integration.updateMany({
      where: { userId },
      data: { settings: readinessScale ? { readinessScale } : {} }
    })
    vi.mocked(fetchIntervalsWellness).mockResolvedValue(records as any)
    await importAll()
    const first = await stored()
    await importAll()
    expect(await stored()).toEqual(first)

    await prisma.wellness.deleteMany({ where: { userId } })
    for (const record of records) {
      await IntervalsService.ingestWebhookWellnessRecords(userId, [record])
    }
    expect(await stored()).toEqual(first)
    if (!readinessScale) expect(first[0]).toEqual([8, 80])
  })
})

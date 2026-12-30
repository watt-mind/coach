import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import {
  createIntervalsPlannedWorkout,
  fetchIntervalsPlannedWorkouts,
  fetchIntervalsWellness,
  normalizeIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout
} from '../../server/utils/intervals'
import {
  persistIntervalsPlannedWorkoutImport,
  writeCanonicalPlannedWorkoutStructure
} from '../../server/utils/canonical-planned-workout-write'
import { acceptActivityRecommendation } from '../../server/utils/recommendation-actions'
import {
  attachRecommendationGuardrails,
  validateRecommendationAcceptanceTarget
} from '../../server/utils/recommendation-guardrails'
import { processSyncQueueItem } from '../../server/utils/intervals-sync'
import { computeStructuredWorkoutHash } from '../../server/utils/planned-workout-structure-sync'
import {
  movePlannedWorkoutForUser,
  updatePlannedWorkoutForUser
} from '../../server/utils/planned-workout-service'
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
  // A duration of 0 is not sent, so the event keeps the one it has.
  ...(data.durationSec && { moving_time: data.durationSec })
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
  it.each([
    ['at once', async () => {}],
    ['from the queue', () => processQueue()]
  ])('keeps the mark of an entered load when published %s', async (name, publish) => {
    await save({ structuredWorkout: Prisma.DbNull, structureHash: null })
    if (name === 'from the queue') offline()
    await edit({ tss: 42 })
    online()
    await publish()

    const { syncStatus, rawJson } = await plan()
    expect(syncStatus).toBe('SYNCED')
    expect(rawJson).toMatchObject({ id: EVENT_ID, coachWattsEnteredLoad: 42 })
  })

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

    // A conflict that the earlier release saved cannot be told from a real one, so it stays.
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
    expect(await plan()).toMatchObject({ ...conflict, structuredWorkout })
  })

  it.each(imports)(
    'keeps a ramp that the text of an earlier release left out (%s)',
    async (_, run) => {
      const imported = await plan()
      const heartRate = { range: { start: 0.7, end: 0.9 }, units: 'LTHR', ramp: true }
      const { structuredWorkout } = imported as any
      structuredWorkout.steps[0] = { type: 'Active', durationSeconds: 1800, heartRate }
      await save({ structuredWorkout })
      await edit({ durationSec: 2400 })
      const sent = calendar.get(EVENT_ID).description
      expect(sent).toContain('ramp 70-90% LTHR')

      const former = sent.replace('ramp ', '')
      for (const isInterrupted of [false, true]) {
        change(EVENT_ID, { description: former })
        await save({
          rawJson: isInterrupted ? (imported.rawJson as any) : calendar.get(EVENT_ID),
          lastSyncedAt: new Date(),
          ...(isInterrupted && {
            modifiedLocally: true,
            syncStatus: 'PENDING',
            lastSyncedAt: null,
            lastStructureEditSource: 'USER',
            lastRemoteStructureSeenAt: imported.lastRemoteStructureSeenAt
          })
        })
        vi.mocked(updateIntervalsPlannedWorkout).mockClear()
        await run()
        const kept = await plan()
        expect(kept.syncConflict).toBe(false)
        expect((kept.structuredWorkout as any).steps[0].heartRate).toMatchObject({ ramp: true })
        expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
        expect(await queue()).toEqual([])
      }

      // Once the event was seen with the ramp, leaving it out is a change made there.
      await edit({ durationSec: 1800 })
      await run()
      const { description } = calendar.get(EVENT_ID)
      expect(description).toContain('ramp ')
      change(EVENT_ID, {
        description: description.replace('ramp ', ''),
        moving_time: 1800
      })
      calendar.get(EVENT_ID).updated = new Date(Date.now() + 120_000).toISOString()
      await run()
      const [step] = ((await plan()).structuredWorkout as any).steps
      expect(step.heartRate.ramp).not.toBe(true)
    }
  )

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

it('an edit saved between two attempts of an import is not lost', async () => {
  const existingRecord = await plan()
  const normalizedPlanned = normalizeIntervalsPlannedWorkout(
    structuredClone(calendar.get(EVENT_ID)),
    userId
  )
  const writes = [
    { lastRemoteStructureSeenAt: new Date() },
    { startTime: '17:45', modifiedLocally: true, syncStatus: 'PENDING' }
  ]
  const plannedWorkout = new Proxy(prisma.plannedWorkout, {
    get: (table: any, method) =>
      method !== 'updateMany'
        ? table[method]
        : async (args: any) => {
            const write = writes.shift()
            if (write) await save(write)
            return table.updateMany(args)
          }
  })
  await persistIntervalsPlannedWorkoutImport({ plannedWorkout } as any, {
    userId,
    existingRecord,
    normalizedPlanned,
    sportSettings: null,
    seenAt: new Date()
  })
  expect(await plan()).toMatchObject({ startTime: '17:45', syncStatus: 'PENDING' })
})

it('an edit saved in the same millisecond as the version an import read is not lost', async () => {
  const existingRecord = await plan()
  await save({
    title: 'Mine',
    modifiedLocally: true,
    syncStatus: 'PENDING',
    updatedAt: existingRecord.updatedAt
  })
  await persistIntervalsPlannedWorkoutImport(prisma, {
    userId,
    existingRecord,
    normalizedPlanned: normalizeIntervalsPlannedWorkout(
      structuredClone(calendar.get(EVENT_ID)),
      userId
    ),
    sportSettings: null,
    seenAt: new Date()
  })
  expect(await plan()).toMatchObject({ title: 'Mine', syncStatus: 'PENDING' })
})

describe('without a connection to Intervals.icu', () => {
  beforeEach(async () => {
    await prisma.integration.deleteMany({ where: { userId } })
  })

  it('an edit does not wait for a publication', async () => {
    await save({ externalId: 'adhoc-1', syncStatus: 'LOCAL_ONLY', rawJson: {} })
    await edit({ title: 'Mine' })
    await edit({ durationSec: 2400 })
    expect(await plan()).toMatchObject({ title: 'Mine', syncStatus: 'LOCAL_ONLY', syncError: null })
    expect(await queue()).toEqual([])
  })
})

describe('an import next to an edit that waits for publication', () => {
  const tomorrow = new Date(today.getTime() + 86400000)
  const day = tomorrow.toISOString().slice(0, 10)
  const setSync = (importPlannedWorkouts: boolean) =>
    prisma.integration.updateMany({
      where: { userId },
      data: { settings: { importPlannedWorkouts } }
    })
  /** A session without steps, moved to tomorrow; then its event gets steps. */
  const moveAndAddSteps = async () => {
    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    change(EVENT_ID, { description: 'Easy' })
    await bulk()
    expect(durations((await plan()).structuredWorkout)).toEqual([])
    await movePlannedWorkoutForUser(userId, (await plan()).id, day)
    expect(await queue()).toHaveLength(1)
    change(EVENT_ID, { description: '- 60m 65%' })
  }

  it.each(imports)('takes new steps and publishes the move with them (%s)', async (_name, run) => {
    await moveAndAddSteps()
    await run()
    await run()
    const merged = await plan()
    expect(merged).toMatchObject({ date: tomorrow, syncStatus: 'PENDING', modifiedLocally: true })
    expect(durations(merged.structuredWorkout)).toEqual([3600])
    expect((await queue()).map((item) => item.structureRevision)).toEqual([
      merged.structureRevision
    ])

    await processQueue()
    expect(calendar.get(EVENT_ID).start_date_local.slice(0, 10)).toBe(day)
    expect(calendar.get(EVENT_ID).description).toContain('1h 65%')
    await run()
    await run()
    const settled = await plan()
    expect(settled).toMatchObject({ date: tomorrow, syncStatus: 'SYNCED', modifiedLocally: false })
    expect(durations(settled.structuredWorkout)).toEqual([3600])
    expect(await queue()).toEqual([])
    expect(updateIntervalsPlannedWorkout).toHaveBeenCalledTimes(1)
  })

  it.each(imports)('does not queue its own publication again (%s)', async (_name, run) => {
    await moveAndAddSteps()
    await run()
    vi.mocked(updateIntervalsPlannedWorkout).mockImplementationOnce(async (_i, id, data) => {
      const event = change(Number(id), published(data))
      await run()
      return event
    })
    await processQueue()
    expect(await queue()).toEqual([])
    expect(await plan()).toMatchObject({ date: tomorrow, syncStatus: 'SYNCED' })
  })

  it.each(imports)('changes nothing while the sync is off (%s)', async (_name, run) => {
    await moveAndAddSteps()
    await setSync(false)
    const before = [await plan(), await queue()]
    await run()
    await run()
    expect([await plan(), await queue()]).toEqual(before)
  })

  it('stops when the connection is gone', async () => {
    await moveAndAddSteps()
    await bulk()
    await prisma.integration.deleteMany({ where: { userId } })
    await processQueue()
    expect(await queue()).toEqual([])
    await webhook()
    expect(await queue()).toEqual([])
    expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect((await plan()).date).toEqual(tomorrow)
  })

  it('keeps the duration and load until the athlete chooses a version', async () => {
    offline()
    await edit({ durationSec: 2700 })
    await edit({ tss: 40 })
    const numbers = { durationSec: 2700, tss: 40, distanceMeters: null }
    const { workout_doc: _doc, ...event } = change(EVENT_ID, {
      description: '- 75m 65%',
      moving_time: 4500,
      icu_training_load: 90,
      distance: 40000
    })
    await webhook({ events: [event] })
    expect(await plan()).toMatchObject({ ...numbers, syncConflict: false })
    await bulk()
    expect(await plan()).toMatchObject({ ...numbers, syncConflict: true })

    online()
    await resolve('keep_local')
    await processQueue()
    expect(calendar.get(EVENT_ID).moving_time).toBe(2700)
    const kept = await plan()
    expect(kept).toMatchObject({ ...numbers, syncStatus: 'SYNCED' })
    expect(durations(kept.structuredWorkout)).toEqual([1350, 1350])
  })
})

it.each(imports)(
  'a session that replaced a published rest day has its length (%s)',
  async (_n, run) => {
    await edit({ type: 'Rest', title: 'Rest Day' })
    // Publishing a rest day does not clear the duration there.
    expect(calendar.get(EVENT_ID).moving_time).toBe(3600)
    await bulk()
    expect(await plan()).toMatchObject({ type: 'Rest', durationSec: 0 })

    change(EVENT_ID, { type: 'Run', name: 'Easy run', description: 'Easy', icu_training_load: 45 })
    await run()
    expect(await plan()).toMatchObject({
      type: 'Run',
      title: 'Easy run',
      durationSec: 3600,
      tss: 45,
      syncConflict: false
    })
  }
)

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

describe('an open conflict and a local write', () => {
  const steps = [{ type: 'Active', durationSeconds: 3000, power: { value: 0.6, units: '%' } }]
  const patchSteps = async () => {
    const { default: handler } =
      await import('../../server/api/workouts/planned/[id]/structure.patch')
    await (handler as any)({ id: (await plan()).id, body: { steps } })
  }
  const generate = async () =>
    writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId: (await plan()).id,
      source: 'AI_GENERATION',
      structure: { steps },
      preservePlannedDuration: 3000,
      syncStatus: 'PENDING'
    })
  const accept = async () => {
    const { id } = await plan()
    const recommendation = await prisma.activityRecommendation.create({
      data: {
        userId,
        date: today,
        recommendation: 'modify',
        confidence: 1,
        reasoning: 'Tired',
        plannedWorkoutId: id,
        analysisJson: attachRecommendationGuardrails(
          { suggested_modifications: { new_title: 'Short', new_duration_min: 50 } },
          await plan(),
          [await plan()]
        ) as any
      }
    })
    const accepted = await acceptActivityRecommendation(userId, recommendation.id)
    expect(accepted).toMatchObject({ success: true })
  }

  it.each([
    ['the step editor', patchSteps],
    ['a generation', generate],
    ['an accepted recommendation', accept],
    ['another sport', () => edit({ type: 'Run' })]
  ])('stays open and unpublished after %s', async (_name, write) => {
    offline()
    await edit({ durationSec: 2700 })
    change(EVENT_ID, { description: '- 75m 65%', moving_time: 4500 })
    await bulk()
    online()
    vi.mocked(updateIntervalsPlannedWorkout).mockClear()

    await write()
    const { syncConflict, pendingRemoteStructuredWorkout } = await plan()
    expect(syncConflict).toBe(true)
    expect(durations(pendingRemoteStructuredWorkout)).toEqual([4500])
    await processQueue()
    // Another version there only renews the one to choose from.
    change(EVENT_ID, { description: '- 80m 65%', moving_time: 4800 })
    await bulk()
    await processQueue()
    expect(updateIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect(calendar.get(EVENT_ID).moving_time).toBe(4800)
    const waiting = await plan()
    expect(waiting).toMatchObject({ syncConflict: true, modifiedLocally: true })
    expect(durations(waiting.pendingRemoteStructuredWorkout)).toEqual([4800])
    expect((waiting.structuredWorkout as any)?.steps?.[0]?.durationSeconds ?? 3000).toBe(3000)
  })

  it('stays open while the same event is imported again', async () => {
    vi.mocked(updateIntervalsPlannedWorkout).mockImplementation(async (_i, id, data) => {
      const { updated: _updated, ...event } = change(Number(id), published(data))
      return event
    })
    await edit({ title: 'Ride' })
    const { lastSyncedAt } = await plan()
    change(EVENT_ID, { description: '- 30m 85%\n- 30m 85%' })
    calendar.get(EVENT_ID).updated = new Date(lastSyncedAt!.getTime() + 20_000).toISOString()
    for (let run = 0; run < 3; run++) {
      await bulk()
      const { syncConflict, pendingRemoteStructuredWorkout } = await plan()
      expect(syncConflict).toBe(true)
      expect(durations(pendingRemoteStructuredWorkout)).toEqual([1800, 1800])
    }
  })
})

describe('steps that no longer belong to a published session', () => {
  const later = () => {
    // Certainly after the publication, whatever the clocks say.
    const event = calendar.get(EVENT_ID)
    event.updated = new Date(Date.now() + 120_000).toISOString()
  }

  it.each(imports)('go when they were removed there (%s)', async (_name, run) => {
    await edit({ title: 'Mine' })
    change(EVENT_ID, { description: 'Free ride', moving_time: 1800, icu_training_load: 20 })
    later()
    await run()
    await run()
    expect(await plan()).toMatchObject({
      durationSec: 1800,
      tss: 20,
      structuredWorkout: null,
      syncConflict: false
    })
  })

  it('wait for the athlete when the time of the removal is unknown', async () => {
    await edit({ title: 'Mine' })
    change(EVENT_ID, { description: 'Free ride', moving_time: 1800 })
    calendar.get(EVENT_ID).updated = undefined
    await bulk()
    await bulk()
    const waiting = await plan()
    expect(waiting).toMatchObject({ syncConflict: true, durationSec: 3600 })
    expect(durations(waiting.structuredWorkout)).toEqual([1800, 1800])

    await resolve('accept_remote')
    expect(await plan()).toMatchObject({ syncConflict: false, durationSec: 1800 })
    expect(durations((await plan()).structuredWorkout)).toEqual([])
  })

  it.each(imports)('go with a gym session that became a run (%s)', async (_name, run) => {
    const exercises = [{ name: 'Squat', sets: 5, reps: '5' }]
    change(EVENT_ID, { type: 'WeightTraining', description: '' })
    await save({ type: 'WeightTraining', structuredWorkout: { steps: [], exercises } })
    await run()
    expect(((await plan()).structuredWorkout as any).exercises).toHaveLength(1)

    change(EVENT_ID, { type: 'Run', description: 'Easy run', moving_time: 1800 })
    await run()
    expect(await plan()).toMatchObject({ type: 'Run', durationSec: 1800, structuredWorkout: null })
  })

  it('go with a published gym session that became a run with the same text', async () => {
    await save({
      type: 'WeightTraining',
      structuredWorkout: { steps: [], exercises: [{ name: 'Squat', sets: 5, reps: '5' }] }
    })
    await edit({ title: 'Legs' })
    change(EVENT_ID, { type: 'Run' })
    later()
    await bulk()
    expect(await plan()).toMatchObject({ type: 'Run', syncConflict: false })
    expect(((await plan()).structuredWorkout as any)?.exercises ?? []).toEqual([])
  })

  it('stay with an unpublished edit of a gym session that became a run', async () => {
    const structuredWorkout = { steps: [], exercises: [{ name: 'Squat', sets: 5, reps: '5' }] }
    change(EVENT_ID, { type: 'WeightTraining', description: '' })
    await save({
      type: 'WeightTraining',
      structuredWorkout,
      modifiedLocally: true,
      syncStatus: 'PENDING'
    })
    change(EVENT_ID, { type: 'Run', description: 'Easy run', moving_time: 1800 })
    await bulk()
    expect(await plan()).toMatchObject({ structuredWorkout, syncConflict: true })
  })
})

describe('the load of a published session', () => {
  /** Intervals.icu answers a publication with these numbers. */
  const answerWith = (numbers: any) =>
    vi
      .mocked(updateIntervalsPlannedWorkout)
      .mockImplementation(async (_i, id, data) =>
        change(Number(id), { ...published(data), ...numbers })
      )

  it.each(imports)('is taken when only it changed there (%s)', async (_name, run) => {
    answerWith({ icu_training_load: 50, icu_distance: 30000, icu_intensity: 70 })
    await edit({ tss: 50 })
    const { structuredWorkout } = await plan()
    Object.assign(calendar.get(EVENT_ID), {
      icu_training_load: 80,
      icu_distance: 35000,
      icu_intensity: 85
    })
    await run()
    await run()
    expect(await plan()).toMatchObject({
      tss: 80,
      distanceMeters: 35000,
      workIntensity: 0.85,
      structuredWorkout,
      syncConflict: false
    })
  })

  it.each([
    ['in the answer', { icu_training_load: 62 }],
    ['only in the calendar', {}],
    ['only in the calendar after an empty answer', { icu_training_load: null }]
  ])('stays as set by hand when theirs comes %s', async (_name, answer) => {
    answerWith(answer)
    await edit({ tss: 50 })
    calendar.get(EVENT_ID).icu_training_load = 62
    await bulk()
    change(EVENT_ID, { name: 'Renamed' })
    await bulk()
    expect(await plan()).toMatchObject({ title: 'Renamed', tss: 50 })

    calendar.get(EVENT_ID).icu_training_load = 80
    await bulk()
    expect(await plan()).toMatchObject({ tss: 80 })
  })

  it('is taken when an answer in between left it out', async () => {
    answerWith({ icu_training_load: 50 })
    await edit({ tss: 50 })
    const { icu_training_load: _load, ...event } = change(EVENT_ID, { name: 'Renamed' })
    await webhook({ events: [event] })
    calendar.get(EVENT_ID).icu_training_load = 80
    await bulk()
    expect(await plan()).toMatchObject({ title: 'Renamed', tss: 80 })
  })

  it('stays as set by hand while its publication is still on its way', async () => {
    vi.mocked(updateIntervalsPlannedWorkout).mockImplementationOnce(async (_i, id, data) => {
      change(Number(id), { ...published(data), icu_training_load: 62 })
      await bulk()
      throw new Error('timeout')
    })
    await edit({ tss: 50 })
    expect(await plan()).toMatchObject({ tss: 50, syncStatus: 'PENDING', syncConflict: false })
  })
})

it('an import without news leaves a recommendation applicable', async () => {
  await edit({ title: 'Mine' })
  const before = await plan()
  const { guardrails } = attachRecommendationGuardrails({}, before, [before])
  const accepts = async () => {
    const currentWorkout = await plan()
    expect(currentWorkout.updatedAt).not.toEqual(before.updatedAt)
    return validateRecommendationAcceptanceTarget({
      recommendationDate: today,
      currentWorkout,
      targetSnapshot: guardrails.targetPlannedWorkout,
      activeWorkoutCountForDate: 1
    }).ok
  }
  await bulk()
  expect(await accepts()).toBe(true)
  change(EVENT_ID, { name: 'Renamed' })
  await bulk()
  expect(await accepts()).toBe(false)
})

describe('without synchronization', () => {
  const setSync = (importPlannedWorkouts: boolean) =>
    prisma.integration.updateMany({
      where: { userId },
      data: { settings: { importPlannedWorkouts } }
    })

  it.each([
    ['a new title', () => edit({ title: 'Birthday ride' })],
    [
      'another day',
      async () =>
        movePlannedWorkoutForUser(
          userId,
          (await plan()).id,
          new Date(today.getTime() + 86400000).toISOString().slice(0, 10)
        )
    ]
  ])('%s survives a deletion there and later imports', async (_name, write) => {
    await edit({ title: 'Mine' })
    await setSync(false)
    await write()
    const { title, date } = await plan()
    await setSync(true)
    await bulk()
    await setSync(false)
    calendar.clear()
    await webhook({ deleted_events: [EVENT_ID] })
    expect(await plan()).toMatchObject({ title, date, modifiedLocally: true })
  })

  it('an edit from an earlier release is not taken for published', async () => {
    await edit({ title: 'Mine' })
    await save({ title: 'Birthday ride', modifiedLocally: true })
    await bulk()
    await webhook({ deleted_events: [EVENT_ID] })
    expect(await plan()).toMatchObject({ title: 'Birthday ride', modifiedLocally: true })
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

it('sends an edited workout to its adopted event also when the first attempt fails', async () => {
  const { id } = await plan()
  const externalId = String(EVENT_ID)
  await save({
    externalId: 'ai_gen_1',
    title: 'Edited',
    managedBy: 'COACH_WATTS',
    syncStatus: 'PENDING',
    modifiedLocally: true,
    structureRevision: 2
  })
  await prisma.plannedWorkoutPublishTarget.create({
    data: { plannedWorkoutId: id, provider: 'intervals', externalId, createdByCoachWatts: true }
  })
  const item = { userId, entityType: 'planned_workout', entityId: id, operation: 'CREATE' }
  await prisma.syncQueue.create({ data: { ...item, structureRevision: 1, payload: { id } } })

  offline()
  await processQueue()
  online()
  await processQueue()

  expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
  expect(calendar.get(EVENT_ID).name).toBe('Edited')
  expect(await plan()).toMatchObject({ externalId, syncStatus: 'SYNCED' })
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

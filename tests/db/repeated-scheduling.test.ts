import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  createPlannedWorkoutForUser,
  preparePlannedWorkoutForUser,
  schedulePreparedPlannedWorkouts
} from '../../server/utils/planned-workout-service'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
const refreshFueling = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../server/utils/nutrition/refresh-stored-fueling', async (original) => ({
  ...(await original<object>()),
  refreshStoredFuelingPlans: refreshFueling
}))
vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'repeated-scheduling' })
}))
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('createError', createError)
vi.stubGlobal('prisma', prisma)

const userId = 'repeated-scheduling'
const otherId = 'repeated-scheduling-other'
const clean = () => prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } })
const count = () => prisma.plannedWorkout.count({ where: { userId } })
const ride = { date: '2027-03-01', title: 'Tempo', type: 'Ride', durationSec: 3600 }

beforeEach(async () => {
  await clean()
  await prisma.user.createMany({
    data: [userId, otherId].map((id) => ({ id, email: `${id}@example.test` }))
  })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

it('saves a planned workout once for repeated and overlapping requests (CW-1508)', async () => {
  const body = { ...ride, creationId: randomUUID() }
  const results = await Promise.all([1, 2, 3].map(() => createPlannedWorkoutForUser(userId, body)))
  results.push(await createPlannedWorkoutForUser(userId, body))
  expect(results.map(({ workout }) => workout.id)).toEqual(Array(4).fill(body.creationId))
  expect(results.filter((result) => !('repeated' in result))).toHaveLength(1)
  expect(await count()).toBe(1)
})

it('adds the same session again under another id, or without one', async () => {
  await createPlannedWorkoutForUser(userId, { ...ride, creationId: randomUUID() })
  await createPlannedWorkoutForUser(userId, { ...ride, creationId: randomUUID() })
  await createPlannedWorkoutForUser(userId, ride)
  await createPlannedWorkoutForUser(userId, ride)
  expect(await count()).toBe(4)
})

it('refuses the id of another athlete and one that is no uuid', async () => {
  const creationId = randomUUID()
  await createPlannedWorkoutForUser(otherId, { ...ride, creationId })
  await expect(createPlannedWorkoutForUser(userId, { ...ride, creationId })).rejects.toMatchObject({
    statusCode: 409
  })
  await expect(
    createPlannedWorkoutForUser(userId, { ...ride, creationId: 'x' })
  ).rejects.toMatchObject({ statusCode: 400 })
  expect(await count()).toBe(0)
})

it('applies a plan once, and clears the calendar once', async () => {
  const scheduleId = randomUUID()
  const apply = async (id: string) =>
    schedulePreparedPlannedWorkouts(
      userId,
      await Promise.all(
        ['2027-03-01', '2027-03-02'].map((date) =>
          preparePlannedWorkoutForUser(userId, { ...ride, date })
        )
      ),
      { replaceFrom: new Date('2027-03-01'), scheduleId: id }
    )
  await Promise.all([apply(scheduleId), apply(scheduleId)])
  await createPlannedWorkoutForUser(userId, ride)
  expect(await apply(scheduleId)).toEqual({ deletedCount: 0, createdCount: 2 })
  expect(await count()).toBe(3)
  expect(await apply(randomUUID())).toEqual({ deletedCount: 3, createdCount: 2 })
})

it('recognizes a repeated plan after its first workout was deleted (CW-1508)', async () => {
  const scheduleId = randomUUID()
  const apply = async () =>
    schedulePreparedPlannedWorkouts(
      userId,
      await Promise.all(
        ['2027-03-01', '2027-03-02'].map((date) =>
          preparePlannedWorkoutForUser(userId, { ...ride, date })
        )
      ),
      { scheduleId }
    )
  await apply()
  await prisma.plannedWorkout.delete({ where: { id: scheduleId } })
  await apply()
  expect(await count()).toBe(1)
})

it('queues the publication that an interrupted request left undone, once (CW-1508)', async () => {
  const creationId = randomUUID()
  const queued = () => prisma.syncQueue.findMany({ where: { userId, entityId: creationId } })
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  expect(await queued()).toHaveLength(0)

  await prisma.plannedWorkout.update({
    where: { id: creationId },
    data: { syncStatus: 'PENDING' }
  })
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  expect(await queued()).toMatchObject([{ operation: 'CREATE', status: 'PENDING' }])

  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.plannedWorkout.update({
    where: { id: creationId },
    data: { externalId: '12345' }
  })
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  expect(await queued()).toHaveLength(0)
})

it('queues it once for overlapping retries (CW-1514)', async () => {
  const creationId = randomUUID()
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  await prisma.plannedWorkout.update({
    where: { id: creationId },
    data: { syncStatus: 'PENDING' }
  })
  await Promise.all(
    [1, 2, 3, 4].map(() => createPlannedWorkoutForUser(userId, { ...ride, creationId }))
  )
  expect(await prisma.syncQueue.count({ where: { userId, entityId: creationId } })).toBe(1)
})

it('refreshes the fueling targets that an interrupted request left (CW-1514)', async () => {
  const day = new Date('2027-03-01')
  const refreshed = () => refreshFueling.mock.calls.map((call: any[]) => call[1])
  const creationId = randomUUID()
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  refreshFueling.mockClear()
  await createPlannedWorkoutForUser(userId, { ...ride, creationId })
  expect(refreshed()).toEqual([[day]])

  // Both start before either is saved
  const overlapping = { ...ride, creationId: randomUUID() }
  refreshFueling.mockClear()
  await Promise.all([1, 2].map(() => createPlannedWorkoutForUser(userId, overlapping)))
  expect(refreshed()).toEqual([[day], [day]])

  const scheduleId = randomUUID()
  const apply = async () =>
    schedulePreparedPlannedWorkouts(userId, [await preparePlannedWorkoutForUser(userId, ride)], {
      scheduleId
    })
  await apply()
  refreshFueling.mockClear()
  await apply()
  expect(refreshed()).toEqual([[day]])
})

it('refreshes the days that an interrupted replacement cleared (CW-1517)', async () => {
  const cleared = new Date('2027-03-06')
  await prisma.nutrition.createMany({
    data: [new Date('2027-02-28'), cleared].map((date) => ({ userId, date }))
  })
  await createPlannedWorkoutForUser(userId, { ...ride, date: '2027-03-06' })
  const options = { replaceFrom: new Date('2027-03-01'), scheduleId: randomUUID() }
  const apply = async () =>
    schedulePreparedPlannedWorkouts(
      userId,
      [await preparePlannedWorkoutForUser(userId, ride)],
      options
    )
  await apply()
  refreshFueling.mockClear()
  await apply()
  expect((refreshFueling.mock.calls as any[][])[0]![1]).toEqual([cleared, new Date('2027-03-01')])
})

it('saves the workout again after it was deleted between the attempts', async () => {
  const body = { ...ride, creationId: randomUUID() }
  await createPlannedWorkoutForUser(userId, body)
  await prisma.plannedWorkout.delete({ where: { id: body.creationId } })
  const again = await createPlannedWorkoutForUser(userId, body)
  expect(again).not.toHaveProperty('repeated')
  expect(await count()).toBe(1)
})

it('lists a report with the days of the zone it was requested in', async () => {
  const report = (id: string, analysisJson?: object) => ({
    id: `${userId}-${id}`,
    userId,
    type: 'CUSTOM',
    status: 'COMPLETED',
    dateRangeStart: new Date('2025-12-31T11:00:00Z'),
    dateRangeEnd: new Date('2026-01-01T10:59:59.999Z'),
    analysisJson
  })
  await prisma.report.createMany({
    data: [
      report('new', { title: 'Week', timezone: 'Pacific/Auckland' }),
      report('old', { title: 'Week' }),
      report('open')
    ]
  })
  const { default: list } = await import('../../server/api/reports/index.get')
  const listed: any[] = await (list as any)({})
  const day = new Date('2026-01-01T00:00:00Z')
  expect(Object.fromEntries(listed.map((r) => [r.id.split('-').at(-1), r.coveredFrom]))).toEqual({
    new: day,
    old: undefined,
    open: undefined
  })
})

it('gives sessions without a time that arrive together different ones', async () => {
  await prisma.user.update({ where: { id: userId }, data: { defaultWorkoutStartTime: '07:00' } })
  const session = { ...ride, date: '2027-04-06', durationSec: 3600 }
  await Promise.all([1, 2].map(() => createPlannedWorkoutForUser(userId, session)))
  await schedulePreparedPlannedWorkouts(userId, [
    await preparePlannedWorkoutForUser(userId, session),
    await preparePlannedWorkoutForUser(userId, { ...session, startTime: '07:30' })
  ])
  const saved = await prisma.plannedWorkout.findMany({
    where: { userId, date: new Date('2027-04-06') },
    select: { startTime: true }
  })
  const times = saved.map(({ startTime }) => startTime).sort()
  expect(times.filter((time) => time === '07:30')).toHaveLength(1)
  expect(new Set(times).size).toBe(4)
})

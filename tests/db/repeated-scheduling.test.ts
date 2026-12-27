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

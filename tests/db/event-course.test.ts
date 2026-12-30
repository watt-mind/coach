import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'

const userId = 'event-course-user'
const otherId = 'event-course-other'
let caller = userId
let body: unknown
let eventId = ''

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => eventId)
vi.stubGlobal('readBody', async () => body)
vi.stubGlobal('createError', (error: object) => Object.assign(new Error(), error))
vi.mock('../../server/utils/auth-guard', () => ({ requireAuth: async () => ({ id: caller }) }))

const save = async () =>
  ((await import('../../server/api/events/[id]/course.put')).default as any)({})
const remove = async () =>
  ((await import('../../server/api/events/[id]/course.delete')).default as any)({})
const stored = () => prisma.eventCourse.findUnique({ where: { eventId } })
const heights = Array.from({ length: 21 }, (_, i) => 100 + i)

beforeEach(async () => {
  caller = userId
  await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } })
  for (const id of [userId, otherId]) {
    await prisma.user.create({ data: { id, email: `${id}@example.test` } })
  }
  const date = new Date('2027-01-10T00:00:00Z')
  const event = await prisma.event.create({ data: { userId, title: 'Race', date, isPublic: true } })
  eventId = event.id
  body = { name: ' race.gpx ', distanceM: 10000.4, elevations: heights }
})
afterAll(() => prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } }))

it('saves, replaces and removes a course', async () => {
  await save()
  expect(await stored()).toMatchObject({
    name: 'race.gpx',
    distanceM: 10000,
    elevations: heights
  })
  body = { distanceM: 5000, elevations: heights.toReversed() }
  await save()
  expect(await stored()).toMatchObject({ name: null, distanceM: 5000 })
  await remove()
  await remove()
  expect(await stored()).toBeNull()
})

it("leaves another athlete's event alone, also a public one", async () => {
  caller = otherId
  await expect(save()).rejects.toMatchObject({ statusCode: 404 })
  caller = userId
  await save()
  caller = otherId
  await remove()
  expect(await stored()).not.toBeNull()
})

it('refuses a course that cannot be right', async () => {
  for (const wrong of [
    { distanceM: 10, elevations: heights },
    { distanceM: 10000, elevations: [1, 2] },
    { distanceM: 10000, elevations: heights.with(3, 20000) },
    { distanceM: 10000, elevations: Array(5000).fill(1) }
  ]) {
    body = wrong
    await expect(save()).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(await stored()).toBeNull()
})

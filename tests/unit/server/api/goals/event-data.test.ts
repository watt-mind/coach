import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

const { prisma, updateEventForUser, updateEventInTransaction } = vi.hoisted(() => ({
  prisma: {
    goal: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    event: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findFirst: vi.fn(),
      upsert: vi.fn()
    },
    user: { findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma))
  } as any,
  updateEventForUser: vi.fn(),
  updateEventInTransaction: vi.fn(async () => async () => {})
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/event-service', () => ({
  updateEventForUser,
  updateEventInTransaction
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))

const details = { title: 'Race', date: '2026-05-01T00:00:00.000Z', distance: 42 }
const saved = { title: 'Race', date: new Date('2026-05-01'), distance: 42 }
const imported = { ...details, source: 'intervals', externalId: '123' }

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  // Before the day of the race, which is the deadline of its goal
  vi.useFakeTimers({ now: new Date('2026-04-15T12:00:00Z'), toFake: ['Date'] })
  vi.clearAllMocks()
  updateEventForUser.mockResolvedValue({ id: 'race' })
  prisma.goal.findUnique.mockResolvedValue({
    id: 'goal-1',
    userId: 'user-1',
    events: [{ id: 'race' }]
  })
  prisma.goal.findMany.mockResolvedValue([])
  prisma.goal.create.mockResolvedValue({ id: 'goal-1' })
  prisma.event.findUnique.mockResolvedValue({ id: 'race' })
  prisma.event.findMany.mockResolvedValue([{ date: saved.date, endDate: null }])
})

// The event service also moves the workout of the race and tells Intervals.icu about the change.
it('saves an imported race of an edited goal through the event service', async () => {
  const { default: handler } = (await import('../../../../../server/api/goals/[id].patch')) as any
  await handler({ context: { params: { id: 'goal-1' } }, body: { eventData: imported } })

  expect(updateEventForUser).toHaveBeenCalledExactlyOnceWith('user-1', 'race', saved)
  expect(prisma.event.update).not.toHaveBeenCalled()
  expect(prisma.event.upsert).not.toHaveBeenCalled()
})

it('saves the linked race of an edited goal under the lock of the goal', async () => {
  const { default: handler } = (await import('../../../../../server/api/goals/[id].patch')) as any
  await handler({ context: { params: { id: 'goal-1' } }, body: { eventData: details } })

  expect(updateEventInTransaction).toHaveBeenCalledExactlyOnceWith(prisma, 'user-1', 'race', saved)
})

it('changes no race that was detached after the goal was read', async () => {
  const goal = { id: 'goal-1', userId: 'user-1' }
  prisma.goal.findUnique
    .mockResolvedValueOnce({ ...goal, events: [{ id: 'race' }] })
    .mockResolvedValue({ ...goal, events: [{ id: 'other' }] })
  const { default: handler } = (await import('../../../../../server/api/goals/[id].patch')) as any

  await expect(
    handler({ context: { params: { id: 'goal-1' } }, body: { eventData: details } })
  ).rejects.toMatchObject({ statusCode: 409 })
  expect(updateEventInTransaction).not.toHaveBeenCalled()
  expect(prisma.goal.update).not.toHaveBeenCalled()
})

it('saves an imported race of a new goal through the event service', async () => {
  const { default: handler } = (await import('../../../../../server/api/goals/index.post')) as any
  const updatedAt = new Date('2026-04-01T10:00:00Z')
  prisma.event.findUnique.mockResolvedValue({ id: 'race', updatedAt })
  await handler({ body: { type: 'EVENT', title: 'Goal', eventData: imported } })

  expect(updateEventForUser).toHaveBeenCalledExactlyOnceWith('user-1', 'race', saved, updatedAt)
  expect(prisma.event.upsert).not.toHaveBeenCalled()
})

it('keeps a race that was edited while its new goal was sent', async () => {
  const { default: handler } = (await import('../../../../../server/api/goals/index.post')) as any
  updateEventForUser.mockRejectedValue(Object.assign(new Error('Changed'), { statusCode: 409 }))

  await expect(
    handler({ body: { type: 'EVENT', title: 'Goal', eventData: imported } })
  ).resolves.toMatchObject({ success: true })
  expect(prisma.goal.create.mock.calls[0]![0].data.events).toEqual({ connect: [{ id: 'race' }] })
})

const patchGoal = async (body: object, events = [{ id: 'race' }]) => {
  prisma.goal.findUnique.mockResolvedValue({ id: 'goal-1', userId: 'user-1', events })
  prisma.event.findMany.mockImplementation(async ({ where }: any) =>
    (where.id?.in ?? []).map((id: string) => ({ id }))
  )
  const { default: handler } = (await import('../../../../../server/api/goals/[id].patch')) as any
  return handler({ context: { params: { id: 'goal-1' } }, body })
}

it.each([
  ['a newly linked race', { eventId: 'other' }, undefined],
  ['the only race of the new links', { eventIds: ['other'] }, undefined],
  ['the named one of several races', { eventId: 'other', eventIds: ['race', 'other'] }, undefined]
])('changes %s and no other', async (_name, links, events) => {
  await patchGoal({ ...links, eventData: details }, events)

  expect(updateEventForUser).toHaveBeenCalledExactlyOnceWith('user-1', 'other', saved)
})

it('changes no race when eventId is not one of eventIds (CW-1462)', async () => {
  await expect(
    patchGoal({ eventIds: ['race'], eventId: 'other', eventData: details })
  ).rejects.toMatchObject({ statusCode: 400 })
  expect(updateEventForUser).not.toHaveBeenCalled()
  expect(prisma.goal.update).not.toHaveBeenCalled()
})

it.each([
  ['keeps a later edit of', '2026-04-02', 0],
  ['still corrects', '2026-03-31', 1]
])('%s an imported race when its goal is sent again', async (_name, updatedAt, updates) => {
  const at = new Date('2026-04-01')
  const id = '3f1c7f0e-6a63-4b0e-9d0c-2f8a5b1f7c11'
  const goal = { id, userId: 'user-1', title: 'Goal', createdAt: at, updatedAt: at }
  prisma.goal.findUnique.mockResolvedValue(goal)
  prisma.goal.update.mockResolvedValue(goal)
  prisma.event.findUnique.mockResolvedValue({ id: 'race', updatedAt: new Date(updatedAt) })
  const { default: handler } = (await import('../../../../../server/api/goals/index.post')) as any
  await handler({ body: { id, type: 'EVENT', title: 'Goal', eventData: imported } })

  expect(updateEventForUser).toHaveBeenCalledTimes(updates)
})

it('refuses details that could belong to several races', async () => {
  await expect(
    patchGoal({ eventData: details }, [{ id: 'race' }, { id: 'other' }])
  ).rejects.toMatchObject({ statusCode: 400 })
  expect(updateEventForUser).not.toHaveBeenCalled()
})

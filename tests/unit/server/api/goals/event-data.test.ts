import { beforeEach, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

const { prisma, updateEventForUser } = vi.hoisted(() => ({
  prisma: {
    goal: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    event: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (run: any) => run(prisma))
  } as any,
  updateEventForUser: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/event-service', () => ({ updateEventForUser }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))

const details = { title: 'Race', date: '2026-05-01T00:00:00.000Z', distance: 42 }
const saved = { title: 'Race', date: new Date('2026-05-01'), distance: 42 }
const imported = { ...details, source: 'intervals', externalId: '123' }

beforeEach(() => {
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
it.each([
  ['the linked race', details],
  ['an imported race', imported]
])('saves %s of an edited goal through the event service', async (_name, eventData) => {
  const { default: handler } = (await import('../../../../../server/api/goals/[id].patch')) as any
  await handler({ context: { params: { id: 'goal-1' } }, body: { eventData } })

  expect(updateEventForUser).toHaveBeenCalledExactlyOnceWith('user-1', 'race', saved)
  expect(prisma.event.update).not.toHaveBeenCalled()
  expect(prisma.event.upsert).not.toHaveBeenCalled()
})

it('saves an imported race of a new goal through the event service', async () => {
  const { default: handler } = (await import('../../../../../server/api/goals/index.post')) as any
  await handler({ body: { type: 'EVENT', title: 'Goal', eventData: imported } })

  expect(updateEventForUser).toHaveBeenCalledExactlyOnceWith('user-1', 'race', saved)
  expect(prisma.event.upsert).not.toHaveBeenCalled()
})

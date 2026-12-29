import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, goals } = vi.hoisted(() => ({
  goals: [
    { id: 'own', userId: 'user-1', title: 'Mine' },
    { id: 'foreign', userId: 'user-2', title: 'Theirs' }
  ],
  db: {
    integration: { findFirst: vi.fn() },
    goal: { findMany: vi.fn() },
    event: {
      create: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/race-day-sessions', () => ({
  clearNewRaceDays: vi.fn(async () => ({ dates: [], queuedRemovals: 0 }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { ...db, $transaction: (run: any) => run({ ...db, $queryRaw: async () => [] }) }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/intervals-sync', () => ({ syncEventToIntervals: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'ev-1')
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

const matching = (where: any) =>
  goals.filter(
    (goal) =>
      (!where?.userId || goal.userId === where.userId) &&
      (!where?.id || where.id.in.includes(goal.id))
  )

// An event of user-1 that is linked to both goals; applies the include filter like Prisma.
const readEvent = ({ include }: any) => ({
  id: 'ev-1',
  userId: 'user-1',
  goals: matching(include.goals === true ? undefined : include.goals.where)
})

const writeRoutes = [
  { name: 'POST /api/events', load: () => import('../../../../../server/api/events/index.post') },
  { name: 'PUT /api/events/[id]', load: () => import('../../../../../server/api/events/[id].put') }
]

const readRoutes = [
  { name: 'GET /api/events', load: () => import('../../../../../server/api/events/index.get') },
  { name: 'GET /api/events/[id]', load: () => import('../../../../../server/api/events/[id].get') }
]

beforeEach(() => {
  vi.clearAllMocks()
  // The goal deadline lookup asks with `OR`, and finds nothing here.
  db.goal.findMany.mockImplementation(async ({ where }: any) => (where?.OR ? [] : matching(where)))
  db.event.findUnique.mockResolvedValue({ userId: 'user-1' })
  db.event.create.mockResolvedValue({ id: 'ev-1' })
  db.event.update.mockResolvedValue({ id: 'ev-1' })
  db.event.findMany.mockImplementation(async (args: any) => [readEvent(args)])
  db.event.findFirst.mockImplementation(async (args: any) => readEvent(args))
})

describe.each(writeRoutes)('$name goal links', ({ load }) => {
  const write = async (goalIds: string[]) =>
    ((await load()).default as any)({
      body: { title: 'Race', date: '2026-10-15T12:00:00.000Z', goalIds }
    })

  it.each([
    ['foreign', ['foreign']],
    ['nonexistent', ['missing']],
    ['mixed', ['own', 'foreign']]
  ])('returns 403 for %s goal ids and writes nothing', async (_name, goalIds) => {
    await expect(write(goalIds)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Not authorized to link one or more goals'
    })
    expect(db.event.create).not.toHaveBeenCalled()
    expect(db.event.update).not.toHaveBeenCalled()
  })

  it('links own goals', async () => {
    await expect(write(['own'])).resolves.toMatchObject({ success: true })
  })
})

describe.each(readRoutes)('$name goal links', ({ load }) => {
  it('omits goals of another user', async () => {
    const result = await ((await load()).default as any)({})
    const event = Array.isArray(result) ? result[0] : result
    expect(event.goals.map((goal: any) => goal.id)).toEqual(['own'])
  })
})

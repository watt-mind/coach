import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, getServerSession, requireAuth } = vi.hoisted(() => ({
  db: { prisma: {} as any },
  getServerSession: vi.fn(),
  requireAuth: vi.fn()
}))
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ public: { siteUrl: 'https://coachwatts.com/' } })
}))
vi.mock('../../../../../server/utils/db', () => db)
vi.mock('../../../../../server/utils/session', () => ({ getServerSession }))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const tokens = vi.fn()
const deleteTokens = vi.fn(async () => ({ count: 2 }))
const clearLegacy = vi.fn()
const rows = (items: unknown[]) => ({ findMany: vi.fn(async () => items) })

function link(resourceType: string, resourceId: string, token: string, expiresAt: Date | null) {
  return { resourceType, resourceId, token, expiresAt, createdAt: new Date('2026-12-01') }
}

async function list() {
  const { default: handler } = await import('../../../../../server/api/share/links.get')
  return handler({} as any)
}
async function stop(body: unknown, session?: unknown) {
  const { default: handler } = await import('../../../../../server/api/share/stop.post')
  return handler({ body, context: { session } } as any)
}

beforeEach(() => {
  vi.clearAllMocks()
  getServerSession.mockResolvedValue({ user: { id: 'user-1' } })
  requireAuth.mockResolvedValue({ id: 'user-1' })
  Object.assign(db.prisma, {
    shareToken: { findMany: tokens, deleteMany: deleteTokens },
    workout: {
      ...rows([{ id: 'w1', title: 'Hill repeats', date: new Date('2026-11-30') }]),
      updateMany: clearLegacy
    },
    wellness: rows([{ id: 'd1', date: new Date('2026-11-29') }]),
    chatRoom: rows([]),
    $transaction: (writes: Promise<unknown>[]) => Promise.all(writes)
  })
})

describe('GET /api/share/links', () => {
  it('lists each shared resource once, with its newest link and its last end', async () => {
    const [early, late] = [new Date('2027-01-05'), new Date('2027-02-05')]
    tokens.mockResolvedValue([
      link('WORKOUT', 'w1', 'new', early),
      link('WORKOUT', 'w1', 'old', late),
      link('WELLNESS', 'd1', 'day', null)
    ])

    const result = await list()

    expect(result).toMatchObject([
      {
        resourceType: 'WORKOUT',
        resourceId: 'w1',
        title: 'Hill repeats',
        date: '2026-11-30',
        url: 'https://coachwatts.com/share/workouts/new',
        expiresAt: late
      },
      { resourceType: 'WELLNESS', title: null, date: '2026-11-29', expiresAt: null }
    ])
    expect(result).toHaveLength(2)
  })

  it('counts a link without an end as the last one', async () => {
    tokens.mockResolvedValue([
      link('WORKOUT', 'w1', 'new', new Date('2027-01-05')),
      link('WORKOUT', 'w1', 'forever', null)
    ])
    expect((await list())[0]!.expiresAt).toBeNull()
  })

  it('asks only for own links that work, and never for those that connect Telegram', async () => {
    tokens.mockResolvedValue([])
    await expect(list()).resolves.toEqual([])

    const { where } = tokens.mock.calls[0]![0]
    expect(where.userId).toBe('user-1')
    expect(where.OR).toEqual([{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }])
    expect(where.resourceType.in).toHaveLength(7)
    expect(where.resourceType.in).not.toContain('TELEGRAM_LINK')
  })

  it('leaves out what was deleted since', async () => {
    tokens.mockResolvedValue([link('CHAT_ROOM', 'gone', 'chat', null)])
    await expect(list()).resolves.toEqual([])
  })

  it.each([
    [null, 401],
    [{ user: { id: 'user-1', isCoaching: true } }, 403],
    [{ user: { id: 'user-1', isImpersonating: true } }, 403]
  ])('refuses %j', async (session, statusCode) => {
    getServerSession.mockResolvedValue(session)
    await expect(list()).rejects.toMatchObject({ statusCode })
    expect(tokens).not.toHaveBeenCalled()
  })
})

describe('POST /api/share/stop', () => {
  it('ends every link of the resource, also the ones from before share tokens', async () => {
    const where = { userId: 'user-1', resourceType: 'WORKOUT', resourceId: 'w1' }
    await expect(stop({ resourceType: 'WORKOUT', resourceId: 'w1' })).resolves.toEqual({ ended: 2 })
    expect(requireAuth.mock.calls[0]![1]).toEqual(['workout:read', 'workout:write'])
    expect(deleteTokens).toHaveBeenCalledWith({ where })
    expect(clearLegacy).toHaveBeenCalledTimes(1)

    await stop({ resourceType: 'CHAT_ROOM', resourceId: 'c1' })
    expect(clearLegacy).toHaveBeenCalledTimes(1)
  })

  it.each([
    { resourceType: 'TELEGRAM_LINK', resourceId: 'x' },
    { resourceType: 'WORKOUT' },
    { resourceType: 'WORKOUT', resourceId: { not: 'x' } },
    null
  ])('answers 400 to %j', async (body) => {
    await expect(stop(body)).rejects.toMatchObject({ statusCode: 400 })
    expect(deleteTokens).not.toHaveBeenCalled()
  })

  it('leaves the links of an athlete to the athlete', async () => {
    const session = { user: { id: 'user-1', isCoaching: true } }
    await expect(
      stop({ resourceType: 'WORKOUT', resourceId: 'w1' }, session)
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(deleteTokens).not.toHaveBeenCalled()
  })
})

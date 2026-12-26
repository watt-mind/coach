import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/admin/oauth/apps/[id].get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    oAuthApp: {
      findUnique: vi.fn()
    },
    oAuthConsent: {
      findMany: vi.fn()
    },
    $queryRaw: vi.fn()
  }
}))

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    getQuery: vi.fn((event: any) => event?.query || {}),
    getRouterParam: vi.fn((event: any) => event?.params?.id)
  }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('GET /api/admin/oauth/apps/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('paginates consents and fetches latest token activity in one batched query', async () => {
    prismaMock.oAuthApp.findUnique.mockResolvedValue({
      id: 'app-1',
      name: 'Demo App',
      clientId: 'client-1',
      _count: { consents: 120, tokens: 150 }
    })
    prismaMock.oAuthConsent.findMany.mockResolvedValue([
      {
        userId: 'u-1',
        createdAt: new Date('2026-04-10T00:00:00.000Z'),
        user: {
          id: 'u-1',
          name: 'Alice',
          email: 'alice@example.com',
          image: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          registrationCountry: 'US'
        }
      },
      {
        userId: 'u-2',
        createdAt: new Date('2026-04-09T00:00:00.000Z'),
        user: {
          id: 'u-2',
          name: 'Bob',
          email: 'bob@example.com',
          image: null,
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
          registrationCountry: 'DE'
        }
      }
    ])
    prismaMock.$queryRaw.mockResolvedValue([
      {
        userId: 'u-1',
        lastUsedAt: new Date('2026-04-15T08:00:00.000Z'),
        lastIp: '1.2.3.4'
      }
    ])

    const res = await handler({ params: { id: 'app-1' }, query: { page: '2', limit: '50' } } as any)

    expect(prismaMock.oAuthConsent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 50, take: 50 })
    )
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1)
    expect(res.pagination).toEqual({
      page: 2,
      limit: 50,
      total: 120,
      totalPages: 3
    })
    expect(res.users[0]).toMatchObject({
      id: 'u-1',
      lastIp: '1.2.3.4'
    })
    expect(res.users[1]).toMatchObject({
      id: 'u-2',
      lastUsedAt: undefined,
      lastIp: undefined
    })
  })
})

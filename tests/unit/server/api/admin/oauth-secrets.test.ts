import { beforeEach, describe, expect, it, vi } from 'vitest'

import developersHandler from '../../../../../server/api/admin/stats/developers.get'
import appDetailHandler from '../../../../../server/api/admin/oauth/apps/[id].get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    apiKey: {
      count: vi.fn(),
      groupBy: vi.fn()
    },
    oAuthApp: {
      count: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn()
    },
    oAuthToken: {
      count: vi.fn(),
      findFirst: vi.fn()
    },
    oAuthConsent: {
      findMany: vi.fn()
    },
    $queryRaw: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

vi.mock('h3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('h3')>()
  return {
    ...actual,
    getRouterParam: vi.fn((event: any, key: string) => event?.context?.params?.[key])
  }
})

describe('Admin OAuth app endpoints omit secret fields', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('selects only non-secret OAuthApp fields in admin developer stats', async () => {
    prismaMock.apiKey.count.mockResolvedValue(0)
    prismaMock.apiKey.groupBy.mockResolvedValue([])
    prismaMock.oAuthApp.count.mockResolvedValue(1)
    prismaMock.oAuthApp.groupBy.mockResolvedValue([{ ownerId: 'owner-1' }])
    prismaMock.oAuthToken.count.mockResolvedValue(0)
    prismaMock.oAuthApp.findMany.mockResolvedValue([
      {
        id: 'app-1',
        name: 'Partner App',
        clientId: 'client-1',
        owner: { name: 'Dev', email: 'dev@example.com' },
        _count: { consents: 2, tokens: 1 }
      }
    ])
    prismaMock.$queryRaw.mockResolvedValue([])

    const res = await developersHandler({} as any)

    const query = prismaMock.oAuthApp.findMany.mock.calls[0]?.[0]
    expect(query?.select).toBeDefined()
    expect(query?.include).toBeUndefined()
    expect(query?.select?.clientSecret).toBeUndefined()
    expect(query?.select?.webhookSecret).toBeUndefined()
    expect(res.oauthApps.list[0]).not.toHaveProperty('clientSecret')
    expect(res.oauthApps.list[0]).not.toHaveProperty('webhookSecret')
  })

  it('selects only non-secret OAuthApp fields in admin OAuth app details', async () => {
    prismaMock.oAuthApp.findUnique.mockResolvedValue({
      id: 'app-1',
      name: 'Partner App',
      clientId: 'client-1',
      owner: { id: 'owner-1', name: 'Dev', email: 'dev@example.com' },
      _count: { consents: 0, tokens: 0 }
    })
    prismaMock.oAuthConsent.findMany.mockResolvedValue([])

    const res = await appDetailHandler({ context: { params: { id: 'app-1' } } } as any)

    const query = prismaMock.oAuthApp.findUnique.mock.calls[0]?.[0]
    expect(query?.select).toBeDefined()
    expect(query?.include).toBeUndefined()
    expect(query?.select?.clientSecret).toBeUndefined()
    expect(query?.select?.webhookSecret).toBeUndefined()
    expect(res.app).not.toHaveProperty('clientSecret')
    expect(res.app).not.toHaveProperty('webhookSecret')
  })
})

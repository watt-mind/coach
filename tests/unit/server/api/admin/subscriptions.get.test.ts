import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/admin/subscriptions.get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    user: {
      groupBy: vi.fn(),
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('GET /api/admin/subscriptions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
    prismaMock.user.groupBy.mockResolvedValue([])
    prismaMock.user.findMany.mockResolvedValue([])
  })

  it('orders recent premium users with null subscriptionStartedAt last', async () => {
    await handler({} as any)

    const query = prismaMock.user.findMany.mock.calls[0]?.[0]
    expect(query?.orderBy).toEqual([
      { subscriptionStartedAt: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'desc' },
      { id: 'desc' }
    ])
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/admin/stats/tickets.get'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    bugReport: {
      groupBy: vi.fn(),
      count: vi.fn()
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

describe('GET /api/admin/stats/tickets', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'admin-1', isAdmin: true } })
  })

  it('sums null and explicit MEDIUM priority counts instead of overwriting', async () => {
    prismaMock.bugReport.groupBy
      .mockResolvedValueOnce([{ status: 'OPEN', _count: { _all: 9 } }])
      .mockResolvedValueOnce([
        { priority: 'MEDIUM', _count: { _all: 5 } },
        { priority: null, _count: { _all: 3 } },
        { priority: 'HIGH', _count: { _all: 1 } }
      ])
    prismaMock.bugReport.count.mockResolvedValueOnce(9)
    prismaMock.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ avg_days: 1.5, resolved: 2n }])

    const res = await handler({} as any)

    expect(res.summary.resolved30d).toBe(2)
    expect(res.summary.avgResolutionDays).toBe('1.5')
    expect(prismaMock.$queryRaw.mock.calls[1]![0].join('?')).toContain(
      'COALESCE("resolvedAt", "updatedAt")'
    )
    expect(res.priorities).toEqual({
      MEDIUM: 8,
      HIGH: 1
    })
  })
})

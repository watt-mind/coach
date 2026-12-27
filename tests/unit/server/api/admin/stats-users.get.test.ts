import { it, expect, vi } from 'vitest'
import handler from '../../../../../server/api/admin/stats/users.get'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { isAdmin: true } })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: query,
    user: { count: async () => 3, groupBy: async () => [] },
    integration: { groupBy: async () => [] },
    account: { groupBy: async () => [] },
    shareToken: { groupBy: async () => [] }
  }
}))
it('limits both activity counts to canonical workouts through now', async () => {
  query.mockResolvedValue([])
  await handler({} as any)
  const activity = query.mock.calls.filter(([sql]) => sql.join('?').includes('FROM "Workout"'))
  expect(activity).toHaveLength(2)
  for (const [sql, start, end] of activity) {
    expect(sql.join('?')).toContain('"isDuplicate" = false')
    expect(sql.join('?')).toContain('"date" <= ?')
    expect(+end).toBeGreaterThan(+start)
  }
})

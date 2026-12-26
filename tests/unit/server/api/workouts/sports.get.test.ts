import { it, expect, vi } from 'vitest'
const groupBy = vi.hoisted(() => vi.fn(async () => [{ type: 'Swim' }]))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { groupBy, findMany: vi.fn(async () => []) } }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/coaching', () => ({ getEffectiveUserId: async () => 'u' }))
it('includes a sport last recorded outside 90 days on request', async () => {
  const handler = (await import('../../../../../server/api/workouts/sports.get')).default
  const result = await handler({ path: '/api/workouts/sports?history=all' } as any)
  expect(result).toEqual(['Swim'])
  expect(groupBy).toHaveBeenCalledWith(
    expect.objectContaining({ where: { userId: 'u', isDuplicate: false, type: { not: null } } })
  )
})

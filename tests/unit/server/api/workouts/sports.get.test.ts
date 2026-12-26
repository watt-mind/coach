import { describe, expect, it, vi } from 'vitest'

const groupBy = vi.hoisted(() => vi.fn(async () => [{ type: 'Run' }, { type: 'Swim' }]))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: any) => fn
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { workout: { groupBy } } }))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: vi.fn(async () => 'user-1')
}))

describe('GET /api/workouts/sports', () => {
  it('lists every sport ever recorded, the most recent first', async () => {
    const handler = (await import('../../../../../server/api/workouts/sports.get')).default as any

    expect(await handler({})).toEqual(['Run', 'Swim'])
    expect(groupBy).toHaveBeenCalledWith({
      by: ['type'],
      where: { userId: 'user-1', isDuplicate: false, type: { not: null } },
      _max: { date: true },
      orderBy: { _max: { date: 'desc' } }
    })
  })
})

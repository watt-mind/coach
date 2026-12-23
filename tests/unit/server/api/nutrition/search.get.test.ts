import { describe, expect, it, vi } from 'vitest'

const { search } = vi.hoisted(() => ({ search: vi.fn(async (..._args: any[]) => []) }))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/services/nutritionDatabaseService', () => ({
  nutritionDatabaseService: { searchFoodDatabase: search }
}))

describe('GET /api/nutrition/search limit', () => {
  it.each([
    [undefined, 10],
    ['abc', 10],
    ['20', 20],
    ['0', 1],
    ['-3', 1],
    ['100000', 50]
  ])('passes limit=%s on as %s', async (limit, expected) => {
    const { default: handler } = await import('../../../../../server/api/nutrition/search.get')
    await (handler as any)({ query: { q: 'oats', limit } })

    expect(search).toHaveBeenLastCalledWith('oats', expected)
  })
})

import { describe, expect, it, vi } from 'vitest'

const { findMany, query } = vi.hoisted(() => ({
  findMany: vi.fn(async (_args: any) => []),
  query: { value: {} as Record<string, string> }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getQuery', () => query.value)
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { strengthExerciseLibraryItem: { findMany } }
}))

describe('GET /api/library/strength-exercises', () => {
  it.each([
    [{}, 50],
    [{ all: 'true' }, undefined]
  ])('limits the list for %j to %s', async (input, take) => {
    query.value = input as Record<string, string>
    const handler = (await import('../../../../../server/api/library/strength-exercises/index.get'))
      .default as any
    await handler({})

    expect(findMany.mock.lastCall?.[0].take).toBe(take)
  })
})

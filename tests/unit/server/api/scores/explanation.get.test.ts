import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ query: {} as Record<string, string> }))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', () => state.query)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    scoreTrendExplanation: {
      findUnique: vi.fn(async () => ({
        analysisData: { executive_summary: 'Strong' },
        score: 9,
        period: 7,
        expiresAt: new Date(Date.now() + 60_000)
      }))
    }
  }
}))

const read = async (query: Record<string, string>) => {
  state.query = { type: 'workout', period: '7', metric: 'overall', ...query }
  const handler = (await import('../../../../../server/api/scores/explanation.get')).default
  return (handler as any)({})
}

describe('cached score explanation', () => {
  it('is returned for the score it was written about', async () => {
    await expect(read({ score: '9' })).resolves.toMatchObject({ cached: true, score: 9 })
  })

  it('is left out once the score has changed, with no text of the server', async () => {
    await expect(read({ score: '6' })).resolves.toEqual({
      analysis: null,
      cached: false,
      generating: false
    })
  })
})

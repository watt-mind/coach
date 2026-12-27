import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  analysisData: { executive_summary: 'Strong' } as Record<string, unknown>,
  workouts: [] as any[]
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', () => state.query)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: async () => state.workouts }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    scoreTrendExplanation: {
      findUnique: vi.fn(async () => ({
        analysisData: state.analysisData,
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

  it('is left out once a workout behind the same score was renamed (CW-1511)', async () => {
    const { fingerprintWorkouts } = await import('../../../../../server/utils/score-trends')
    state.workouts = [{ date: new Date(), title: 'Tempo', type: 'Ride', durationSec: 3600 }]
    state.analysisData = {
      executive_summary: 'Strong',
      workoutFingerprints: fingerprintWorkouts(state.workouts, 'UTC')
    }
    await expect(read({ score: '9' })).resolves.toMatchObject({
      cached: true,
      analysis: { executive_summary: 'Strong' }
    })

    state.workouts = [{ ...state.workouts[0], title: 'Race' }]
    await expect(read({ score: '9' })).resolves.toMatchObject({ cached: false, analysis: null })
  })
})

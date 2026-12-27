import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])

const { checkQuota, dispatchTask } = vi.hoisted(() => ({
  checkQuota: vi.fn(),
  dispatchTask: vi.fn(async () => ({ id: 'run-1' }))
}))

// Score explanations use the auto-imported client
vi.stubGlobal('prisma', { user: { findUnique: vi.fn(async () => ({ id: 'user-1' })) } })

vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: { findById: vi.fn(async () => ({ id: 'w1' })) }
}))
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'a@example.com' } }))
}))
vi.mock('../../../../server/utils/db', () => {
  const prisma = {
    $queryRaw: vi.fn(),
    $transaction: (run: any) => run(prisma),
    user: { findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'UTC' })) },
    workout: {
      findFirst: vi.fn(async () => ({ id: 'w1', plannedWorkoutId: 'p1' })),
      findMany: vi.fn(async () => [{ id: 'w1' }])
    },
    reportTemplate: { findFirst: vi.fn(async () => ({ id: 'template-1' })) },
    report: {
      create: vi.fn(async () => ({ id: 'report-1' })),
      findMany: async () => [],
      update: vi.fn()
    },
    goal: {
      findUnique: vi.fn(async () => ({
        userId: 'user-1',
        events: [],
        targetDate: new Date('2027-03-28')
      }))
    },
    plannedWorkout: { findFirst: vi.fn(async () => ({ id: 'w1' })) }
  }
  return { prisma }
})

const handlers: Record<string, () => Promise<{ default: any }>> = {
  adherence: () => import('../../../../server/api/workouts/[id]/analyze-adherence.post'),
  recommendations: () => import('../../../../server/api/recommendations/generate.post'),
  reports: () => import('../../../../server/api/reports/generate.post'),
  transcribe: () => import('../../../../server/api/chat/transcribe.post'),
  tts: () => import('../../../../server/api/chat/tts.post'),
  scores: () => import('../../../../server/api/scores/generate-explanations.post'),
  nutritionTrends: () => import('../../../../server/api/scores/nutrition-trends-explanation.post'),
  workoutTrends: () => import('../../../../server/api/scores/workout-trends-explanation.post'),
  photo: () => import('../../../../server/api/nutrition/estimate-photo.post'),
  plan: () => import('../../../../server/api/plans/initialize.post'),
  guide: () => import('../../../../server/api/recommendations/[id]/guide.post'),
  messages: () => import('../../../../server/api/workouts/planned/[id]/messages.post')
}

async function deniedOperation(name: string, denied: string, body: any = {}) {
  checkQuota.mockImplementation(async (_userId: string, operation: string) => {
    if (operation === denied) {
      throw Object.assign(new Error(`Quota exceeded for ${operation}.`), {
        statusCode: 429,
        data: { operation }
      })
    }
    return { operation, limit: Infinity }
  })
  const handler = (await handlers[name]!()).default
  return handler({ params: { id: 'w1' }, body }).then(
    () => null,
    (error: any) => error
  )
}

describe('endpoints check the allowance that their usage counts towards (CW-1242)', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['adherence', 'analyze_plan_adherence', {}],
    ['recommendations', 'generate_recommendations', {}],
    ['reports', 'custom_report_generation', { type: 'CUSTOM', config: {} }],
    ['reports', 'unified_report_generation', { type: 'WEEKLY_ANALYSIS' }],
    ['transcribe', 'chat_transcription', {}],
    ['transcribe', 'chat', {}],
    ['tts', 'chat_tts', { text: 'Hello' }],
    ['scores', 'score_explanations', {}],
    ['nutritionTrends', 'trend_explanation', { summary: {} }],
    ['workoutTrends', 'trend_explanation', { summary: {} }],
    ['photo', 'nutrition_photo_estimate', { imageBase64: 'aGVsbG8=' }],
    ['plan', 'plan_structure', { goalId: 'g1', startDate: '2026-12-28' }],
    ['guide', 'generate_implementation_guide', {}],
    ['messages', 'generate_workout_messages', {}]
  ])('%s: %s', async (name, operation, body) => {
    const error = await deniedOperation(name, operation, body)

    expect(error).toMatchObject({ statusCode: 429, data: { operation } })
    // The text is shown to athletes, so it does not contain the id of the operation.
    expect(error.message).not.toContain('_')
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('starts a custom report when only the allowance of the other reports is used up', async () => {
    const error = await deniedOperation('reports', 'unified_report_generation', {
      type: 'CUSTOM',
      config: { dataType: 'workouts' }
    })

    expect(error).toBeNull()
    expect(dispatchTask).toHaveBeenCalledTimes(1)
  })
})

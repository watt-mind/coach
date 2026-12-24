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

vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'a@example.com' } }))
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'UTC' })) },
    workout: { findFirst: vi.fn(async () => ({ id: 'w1', plannedWorkoutId: 'p1' })) },
    report: { create: vi.fn(async () => ({ id: 'report-1' })), update: vi.fn() }
  }
}))

const handlers: Record<string, () => Promise<{ default: any }>> = {
  adherence: () => import('../../../../server/api/workouts/[id]/analyze-adherence.post'),
  recommendations: () => import('../../../../server/api/recommendations/generate.post'),
  reports: () => import('../../../../server/api/reports/generate.post'),
  transcribe: () => import('../../../../server/api/chat/transcribe.post'),
  tts: () => import('../../../../server/api/chat/tts.post')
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
    ['adherence', 'workout_analysis', {}],
    ['recommendations', 'generate_recommendations', {}],
    ['reports', 'custom_report_generation', { type: 'CUSTOM', config: {} }],
    ['reports', 'unified_report_generation', { type: 'WEEKLY_ANALYSIS' }],
    ['transcribe', 'chat_transcription', {}],
    ['transcribe', 'chat', {}],
    ['tts', 'chat_tts', { text: 'Hello' }]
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
      config: {}
    })

    expect(error).toBeNull()
    expect(dispatchTask).toHaveBeenCalledTimes(1)
  })
})

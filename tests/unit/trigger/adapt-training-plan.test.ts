import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAdaptTrainingPlan } from '../../../trigger/adapt-training-plan'
import { prisma } from '../../../server/utils/db'
import { dispatchTask, dispatchTaskAndWait } from '../../../server/utils/task-dispatcher'
import { checkQuota } from '../../../server/utils/quotas/engine'
import { trainingPlanRepository } from '../../../server/utils/repositories/trainingPlanRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    trainingWeek: { findFirst: vi.fn() },
    plannedWorkout: {
      findMany: vi.fn(),
      count: vi.fn(),
      createMany: vi.fn(),
      deleteMany: vi.fn()
    },
    $transaction: vi.fn()
  }
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  dispatchTaskAndWait: vi.fn()
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC')
}))
vi.mock('../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/task-run-events', () => ({ publishTaskRunStartedEvent: vi.fn() }))
vi.mock('../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: { getById: vi.fn() }
}))

const workout = (id: string, date: string, overrides: Record<string, unknown> = {}) => ({
  id,
  userId: 'user-1',
  externalId: `ext-${id}`,
  date: new Date(date),
  title: id,
  completed: false,
  managedBy: 'COACH_WATTS',
  trainingWeekId: 'week-1',
  syncStatus: null,
  structuredWorkout: null,
  ...overrides
})

// Today is Wednesday 2026-03-18.
const existing = [
  workout('past-missed', '2026-03-16'),
  workout('today', '2026-03-18'),
  workout('future-ai', '2026-03-19'),
  workout('future-completed', '2026-03-20', { completed: true }),
  workout('future-user', '2026-03-21', { managedBy: 'USER' }),
  workout('future-independent', '2026-03-21', { trainingWeekId: null }),
  workout('future-ai-2', '2026-03-22')
]

const payload = { planId: 'plan-1', userId: 'user-1', adaptationType: 'RECALCULATE_WEEK' }

describe('adapt-training-plan task', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-18T12:00:00Z') })
    vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue({
      id: 'week-1',
      startDate: new Date('2026-03-16'),
      endDate: new Date('2026-03-22')
    } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce(existing as any)
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: { success: true } })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.mocked(prisma.plannedWorkout.findMany).mockReset()
  })

  it('generates the current week, anchoring all but future incomplete Coach Watts workouts', async () => {
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(3)

    await expect(runAdaptTrainingPlan(payload)).resolves.toEqual({
      success: true,
      trainingWeekId: 'week-1',
      workoutsCreated: 3
    })

    expect(dispatchTaskAndWait).toHaveBeenCalledExactlyOnceWith(
      'generate-weekly-plan',
      expect.objectContaining({
        userId: 'user-1',
        trainingWeekId: 'week-1',
        anchorWorkoutIds: [
          'past-missed',
          'today',
          'future-completed',
          'future-user',
          'future-independent'
        ],
        userInstructions: expect.stringContaining('from 2026-03-19 to 2026-03-22')
      })
    )
    expect(prisma.plannedWorkout.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        date: { gt: new Date('2026-03-18'), lte: new Date('2026-03-22') },
        id: { notIn: existing.map((w) => w.id) }
      })
    })
    expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.createMany).not.toHaveBeenCalled()
  })

  it.each([
    ['fails', { ok: false, error: new Error('AI down') }, /existing workouts were kept/],
    ['returns nothing', { ok: true, output: { success: true } }, /existing workouts were kept/],
    [
      'is blocked by quota',
      { ok: true, output: { success: false, reason: 'QUOTA_EXCEEDED' } },
      /quota exceeded/
    ]
  ])('fails without touching workouts when generation %s', async (_, result, message) => {
    vi.mocked(dispatchTaskAndWait).mockResolvedValue(result as any)
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(0)

    await expect(runAdaptTrainingPlan(payload)).rejects.toThrow(message)
    expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.createMany).not.toHaveBeenCalled()
  })

  it('reports a week set to 0 hours as recalculated, because its workouts are gone (CW-1413)', async () => {
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({
      ok: true,
      output: { success: true, planId: 'weekly-1', workoutCount: 0 }
    })
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(0)

    await expect(runAdaptTrainingPlan(payload)).resolves.toMatchObject({
      success: true,
      workoutsCreated: 0
    })
  })

  it('has nothing left to do when a later request planned the week (CW-1516)', async () => {
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({
      ok: true,
      output: { success: false, skipped: true, reason: 'SUPERSEDED' }
    })
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(0)

    await expect(
      runAdaptTrainingPlan({ ...payload, requestedAt: '2026-03-18T11:00:00.000Z' })
    ).resolves.toMatchObject({ success: true, workoutsCreated: 0 })
    expect(vi.mocked(dispatchTaskAndWait).mock.calls[0]![1]).toMatchObject({
      requestedAt: '2026-03-18T11:00:00.000Z'
    })
  })

  it('passes on when a run without a time was queued (CW-1538)', async () => {
    const createdAt = new Date('2026-03-18T10:00:00.000Z')
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(1)
    vi.mocked(dispatchTaskAndWait).mockResolvedValue({ ok: true, output: { success: true } })

    await runAdaptTrainingPlan(payload, { ctx: { run: { createdAt } } })

    expect(vi.mocked(dispatchTaskAndWait).mock.calls[0]![1]).toMatchObject({
      requestedAt: createdAt.toISOString()
    })
  })

  it('does not generate on the last day of the week', async () => {
    vi.setSystemTime(new Date('2026-03-22T12:00:00Z'))
    await expect(runAdaptTrainingPlan(payload)).rejects.toThrow('no days left')
    expect(dispatchTaskAndWait).not.toHaveBeenCalled()
  })

  it('does not report success for an adaptation it cannot do', async () => {
    await expect(
      runAdaptTrainingPlan({ ...payload, adaptationType: 'PUSH_FORWARD' })
    ).rejects.toThrow('not available')
  })
})

describe('POST /api/plans/adapt', () => {
  const post = async (adaptationType = 'RECALCULATE_WEEK') => {
    const handler = (await import('../../../server/api/plans/adapt.post')).default as any
    return handler({ body: { planId: 'plan-1', adaptationType } })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(trainingPlanRepository.getById).mockResolvedValue({ id: 'plan-1' } as any)
    vi.mocked(checkQuota).mockResolvedValue({ allowed: true } as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' })
  })

  it('checks the weekly generation quota and dispatches one attempt', async () => {
    await expect(post()).resolves.toEqual({ success: true, jobId: 'run-1' })
    expect(checkQuota).toHaveBeenCalledWith('user-1', 'weekly_plan_generation')
    expect(dispatchTask).toHaveBeenCalledWith(
      'adapt-training-plan',
      { ...payload, requestedAt: expect.any(String) },
      { tags: ['user:user-1'], retry: { maxAttempts: 1 } }
    )
  })

  it('returns 429 and dispatches nothing when the quota is used up', async () => {
    vi.mocked(checkQuota).mockRejectedValue(
      Object.assign(new Error('Quota exceeded'), { statusCode: 429 })
    )
    await expect(post()).rejects.toMatchObject({ statusCode: 429 })
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('rejects an adaptation type that is not implemented', async () => {
    await expect(post('PUSH_FORWARD')).rejects.toMatchObject({ statusCode: 400 })
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

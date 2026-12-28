import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  body: {} as Record<string, unknown>,
  workout: {} as Record<string, unknown>,
  update: vi.fn(),
  lock: vi.fn(),
  link: vi.fn(),
  enqueue: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => {
  const prisma: any = {
    $transaction: async (run: any) => run(prisma),
    plannedWorkout: {
      findUnique: async () => h.workout,
      findFirst: async () => ({ id: 'q' }),
      update: h.update
    },
    workout: { findFirst: async () => h.workout }
  }
  return { prisma }
})
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    getById: async () => ({ id: 'q' }),
    assertTrainingWeekOwned: async () => ({
      startDate: new Date('2026-03-16T00:00:00Z'),
      endDate: new Date('2026-03-22T00:00:00Z')
    })
  }
}))
vi.mock('../../../../../server/utils/planned-workout-linking', () => ({
  assertSameDayAsPlan: vi.fn(),
  findVisibleWorkout: async () => h.workout,
  linkWorkoutToPlannedWorkout: h.link,
  publishLinkEvents: vi.fn()
}))
vi.mock('../../../../../server/utils/serializable-transaction', () => ({
  runSerializable: async (run: (tx: unknown) => unknown) =>
    run({
      workout: { findFirst: async () => h.workout },
      plannedWorkout: { findFirst: async () => ({ id: 'q' }) }
    })
}))
vi.mock('../../../../../server/utils/user-lock', () => ({
  lockUser: h.lock,
  USER_LOCK_TRANSACTION: {}
}))
vi.mock('../../../../../server/utils/date', () => ({ getUserTimezone: async () => 'UTC' }))
vi.mock('../../../../../server/utils/workout-analysis-result', () => ({
  markAnalysesOutdatedByPlan: vi.fn()
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {}
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => false
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({
  checkQuota: vi.fn(),
  isQuotaExceededError: () => false,
  resolveEffectiveTierForUser: async () => 'PRO'
}))
vi.mock('../../../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: h.enqueue
}))

// complete.post imports it, the other handlers take the global
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getRouterParam: () => 'w'
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async () => h.body)
vi.stubGlobal('getRouterParam', () => 'w')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const call = async (path: string) => ((await import(path)).default as any)({})

beforeEach(() => vi.clearAllMocks())

describe('guards of the plan week page', () => {
  it('links a session only to a week that holds its day', async () => {
    const path = '../../../../../server/api/workouts/planned/[id]/link.post'
    h.body = { trainingWeekId: 'week-b' }
    h.workout = { userId: 'user-1', date: new Date('2026-03-12T00:00:00Z') }
    await expect(call(path)).rejects.toMatchObject({ statusCode: 400 })
    expect(h.update).not.toHaveBeenCalled()

    h.workout = { userId: 'user-1', date: new Date('2026-03-22T00:00:00Z') }
    await expect(call(path)).resolves.toEqual({ success: true })
  })

  it('compares the day that the session has once it is locked', async () => {
    h.body = { trainingWeekId: 'week-b' }
    h.workout = { userId: 'user-1', date: new Date('2026-03-22T00:00:00Z') }
    // A move to the next Monday commits while the request waits for its turn.
    h.lock.mockImplementationOnce(async () => {
      h.workout = { userId: 'user-1', date: new Date('2026-03-23T00:00:00Z') }
    })
    await expect(
      call('../../../../../server/api/workouts/planned/[id]/link.post')
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(h.update).not.toHaveBeenCalled()
  })

  it('does not replace a link that the sender did not know of', async () => {
    const path = '../../../../../server/api/workouts/[id]/link.post'
    h.workout = { id: 'w', plannedWorkoutId: 'p' }
    h.body = { plannedWorkoutId: 'q', expectUnlinked: true }
    await expect(call(path)).rejects.toMatchObject({ statusCode: 409 })
    expect(h.link).not.toHaveBeenCalled()

    h.body = { plannedWorkoutId: 'q' }
    await expect(call(path)).resolves.toEqual({ success: true })
  })

  it('does not replace a link that changed since the sender saw it', async () => {
    const path = '../../../../../server/api/workouts/[id]/link.post'
    h.workout = { id: 'w', plannedWorkoutId: 'other' }
    h.body = { plannedWorkoutId: 'q', expectedPlannedWorkoutId: 'p' }
    await expect(call(path)).rejects.toMatchObject({ statusCode: 409 })
    expect(h.link).not.toHaveBeenCalled()

    h.workout = { id: 'w', plannedWorkoutId: 'p' }
    await expect(call(path)).resolves.toEqual({ success: true })
  })

  it('does not complete with an activity whose link changed since it was picked', async () => {
    const path = '../../../../../server/api/planned-workouts/[id]/complete.post'
    h.workout = { id: 'w', plannedWorkoutId: 'b' }
    for (const expected of [{ expectUnlinked: true }, { expectedPlannedWorkoutId: 'p' }]) {
      h.body = { workoutId: 'w', ...expected }
      await expect(call(path)).rejects.toMatchObject({ statusCode: 409 })
    }
    expect(h.link).not.toHaveBeenCalled()

    // Clients that send no expectation behave as before
    h.link.mockResolvedValueOnce({ workout: h.workout, plannedWorkout: { id: 'w' } })
    h.body = { workoutId: 'w' }
    await expect(call(path)).resolves.toMatchObject({ success: true })
  })

  it.each([{ type: 'Rest' }, { type: 'Other', category: 'Note' }, { type: 'Note' }])(
    'generates no steps for %j',
    async (entry) => {
      h.workout = { userId: 'user-1', ...entry, user: {} }
      await expect(
        call('../../../../../server/api/workouts/planned/[id]/generate-structure.post')
      ).rejects.toMatchObject({ statusCode: 400 })
      expect(h.enqueue).not.toHaveBeenCalled()
    }
  )
})

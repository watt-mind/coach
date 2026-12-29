import { beforeEach, describe, expect, it, vi } from 'vitest'

import { planningTools } from '../../../../server/utils/ai-tools/planning'
import { buildQuotaErrorPayload } from '../../../../server/utils/quotas/engine'
import {
  markStructureGenerationRunCompleted,
  markStructureGenerationRunFailed
} from '../../../../server/utils/structure-generation-run'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'
import { STRUCTURE_GENERATION_RUN_STALE_AFTER_MS } from '../../../../server/utils/workout-ai-timeouts'

/** Users, workouts, runs and usage in memory. Locking a user waits for the previous holder. */
const model = vi.hoisted(() => {
  const state = {
    runs: [] as any[],
    used: 0,
    logged: [] as any[],
    denials: [] as any[],
    revisions: new Map<string, number>()
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 1))
  let lock = Promise.resolve()

  const isNew = (value: Date | null, cutoff: Date) => value !== null && value >= cutoff
  const client = {
    user: {
      findUnique: async () => ({
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        trialEndsAt: null,
        timezone: 'UTC'
      })
    },
    partnerCampaignRedemption: { findFirst: async () => null },
    integration: { findFirst: async () => null },
    plannedWorkout: {
      findFirst: async ({ where }: any) => ({ ...where, date: new Date(), user: {} }),
      findUnique: async ({ where }: any) => ({
        ...where,
        userId: 'user-1',
        date: new Date(),
        user: {}
      }),
      update: async ({ where }: any) => {
        const generationRevision = (state.revisions.get(where.id) ?? 0) + 1
        state.revisions.set(where.id, generationRevision)
        return { generationRevision }
      }
    },
    workoutStructureGenerationRun: {
      findFirst: async ({ where }: any) =>
        state.runs.find(
          (run) =>
            run.plannedWorkoutId === where.plannedWorkoutId && where.status.in.includes(run.status)
        ) ?? null,
      findMany: async ({ where }: any) => {
        await tick()
        const [started, created] = where.OR
        return state.runs.filter(
          (run) =>
            run.userId === where.userId &&
            where.status.in.includes(run.status) &&
            (run.startedAt
              ? isNew(run.startedAt, started.startedAt.gte)
              : isNew(run.createdAt, created.createdAt.gte))
        )
      },
      updateMany: async ({ where, data }: any) => {
        for (const run of state.runs) {
          if (where.id && run.id !== where.id) continue
          if (where.plannedWorkoutId && run.plannedWorkoutId !== where.plannedWorkoutId) continue
          if (where.status.in.includes(run.status)) Object.assign(run, data)
        }
      },
      update: async () => ({}),
      create: async ({ data }: any) => {
        await tick()
        const run = {
          id: `run-${state.runs.length + 1}`,
          startedAt: null,
          createdAt: new Date(),
          ...data
        }
        state.runs.push(run)
        return run
      }
    },
    llmUsage: {
      findMany: async ({ where }: any) =>
        state.logged.filter((usage) =>
          where.OR.some(
            (run: any) => run.entityId === usage.entityId && usage.createdAt >= run.createdAt.gte
          )
        )
    },
    quotaDenial: { create: async ({ data }: any) => state.denials.push(data) },
    $queryRaw: async (sql: TemplateStringsArray) => {
      if (sql.join('').includes('FOR NO KEY UPDATE')) throw new Error('Lock outside a transaction')
      await tick()
      return [{ count: state.used, firstUsedAt: new Date() }]
    }
  }
  const prisma = {
    ...client,
    $transaction: async (run: any) => {
      let release = () => {}
      let before: any[] | undefined
      const tx = {
        ...client,
        $queryRaw: async (sql: TemplateStringsArray) => {
          if (!sql.join('').includes('FOR NO KEY UPDATE')) return client.$queryRaw(sql)
          const previous = lock
          lock = new Promise((resolve) => (release = resolve))
          await previous
          before = structuredClone(state.runs)
        }
      }
      try {
        return await run(tx)
      } catch (error) {
        if (before) state.runs = before
        throw error
      } finally {
        release()
      }
    }
  }
  return { state, prisma }
})

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async () => ({}))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../server/utils/db', () => ({ prisma: model.prisma }))
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    getById: async (id: string) => ({ id }),
    update: async (id: string) => ({ id })
  }
}))

const LIMIT = 5
const { state } = model

const generate = async (id: string) =>
  (await import('../../../../server/api/workouts/planned/[id]/generate-structure.post')).default({
    params: { id }
  } as any)
const adjust = async (id: string) =>
  (await import('../../../../server/api/workouts/planned/[id]/adjust.post')).default({
    params: { id }
  } as any)
const tools = planningTools('user-1', 'UTC', {} as any) as any
const tool = (name: string) => (id: string) =>
  tools[name].execute({ workout_id: id, instructions: 'easier' }, {})

const run = (overrides = {}) => ({
  id: 'run-old',
  userId: 'user-1',
  plannedWorkoutId: 'pw-old',
  status: 'RUNNING',
  startedAt: new Date(),
  createdAt: new Date(),
  ...overrides
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(dispatchTask).mockResolvedValue({ id: 'task-1' } as any)
  state.runs = []
  state.denials = []
  state.logged = []
  state.used = LIMIT - 1
})

describe('structure generation allowance', () => {
  it.each([
    ['generate', [generate, generate, generate]],
    [
      'every entry point',
      [generate, adjust, tool('adjust_planned_workout'), tool('generate_planned_workout_structure')]
    ]
  ])('starts one run when one is left: %s', async (_name, requests) => {
    const results = await Promise.allSettled(requests.map((request, i) => request(`pw-${i}`)))

    const refused = results.filter((result) => result.status === 'rejected')
    expect(refused).toHaveLength(requests.length - 1)
    for (const { reason } of refused as PromiseRejectedResult[]) {
      expect(reason.statusCode).toBe(429)
      expect(reason.data).toMatchObject({
        code: 'QUOTA_EXCEEDED',
        operation: 'generate_structured_workout',
        limit: LIMIT,
        used: LIMIT,
        remaining: 0
      })
      expect(Object.keys(reason.data)).toEqual(Object.keys(buildQuotaErrorPayload({} as any)))
    }
    expect(state.runs).toHaveLength(1)
    expect(dispatchTask).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(state.denials).toHaveLength(refused.length))
  })

  it('reports the limit from a workout edit, which is saved anyway', async () => {
    const update = (id: string) =>
      tools.update_planned_workout.execute({ workout_id: id, generate_structure: true }, {})
    const results = await Promise.all([update('pw-1'), update('pw-2')])
    expect(results.map((result) => result.structure_generation).sort()).toEqual([
      'failed',
      'queued'
    ])
    expect(results.find((result) => result.structure_error)?.structure_error).toContain('Quota')
  })

  it.each([
    ['completed', () => markStructureGenerationRunCompleted('run-old')],
    ['failed', () => markStructureGenerationRunFailed('run-old', 'error')]
  ])('is free again once a run has %s', async (_name, finish) => {
    state.runs = [run()]
    await expect(generate('pw-1')).rejects.toMatchObject({ statusCode: 429 })
    await finish()
    await expect(generate('pw-1')).resolves.toMatchObject({ success: true })
  })

  it.each([
    ['running', (old: Date) => run({ startedAt: old, createdAt: old })],
    ['waiting', (old: Date) => run({ status: 'PENDING', startedAt: null, createdAt: old })]
  ])('is not held by a stale %s run', async (_name, build) => {
    state.runs = [build(new Date(Date.now() - STRUCTURE_GENERATION_RUN_STALE_AFTER_MS - 1000))]
    await expect(generate('pw-1')).resolves.toMatchObject({ success: true })
  })

  it('does not count the run that the request replaces', async () => {
    state.runs = [run({ plannedWorkoutId: 'pw-1' })]
    await expect(generate('pw-1')).resolves.toMatchObject({ success: true })
    expect(state.runs.map((item) => item.status)).toEqual(['SUPERSEDED', 'PENDING'])
  })

  it('keeps the active run when its replacement is refused', async () => {
    state.runs = [run({ plannedWorkoutId: 'pw-1' }), run({ id: 'run-2' })]
    await expect(generate('pw-1')).rejects.toMatchObject({ statusCode: 429 })
    expect(state.runs.map((item) => item.status)).toEqual(['RUNNING', 'RUNNING'])
  })

  it('does not count a run twice once its usage is logged', async () => {
    // The usage row of the run is already part of `used`, and the run is still saving.
    state.used = LIMIT - 1
    state.runs = [run()]
    state.logged = [{ entityId: 'pw-old', createdAt: new Date(Date.now() + 1000) }]
    await expect(generate('pw-1')).resolves.toMatchObject({ success: true })
  })

  it('still holds a unit for a run that follows an earlier logged one', async () => {
    state.runs = [run()]
    state.logged = [{ entityId: 'pw-old', createdAt: new Date(Date.now() - 60_000) }]
    await expect(generate('pw-1')).rejects.toMatchObject({ statusCode: 429 })
  })

  it('lets parallel requests through while allowance is left', async () => {
    state.used = 0
    await Promise.all(['pw-1', 'pw-2', 'pw-3'].map(generate))
    expect(state.runs).toHaveLength(3)
  })
})

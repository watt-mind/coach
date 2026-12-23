import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../../server/utils/session'
import { enqueuePlannedWorkoutStructureAdjustment } from '../../../../../../server/utils/planned-workout-structure-trigger'
import { dispatchTask } from '../../../../../../server/utils/task-dispatcher'
import { planningTools } from '../../../../../../server/utils/ai-tools/planning'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'workout-1',
        date: new Date(),
        user: { timezone: 'UTC' }
      })
    },
    workoutTemplate: {
      findFirst: vi.fn().mockResolvedValue({ id: 'template-1', userId: 'user-1' })
    }
  }
}))

vi.mock('../../../../../../server/utils/quotas/engine', () => ({
  checkQuota: vi.fn(),
  resolveEffectiveTierForUser: vi.fn(async () => 'PRO')
}))

vi.mock('../../../../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureAdjustment: vi.fn()
}))

vi.mock('../../../../../../server/utils/library-access', () => ({
  getLibraryAccessContext: vi.fn(() => ({ isCoaching: false })),
  getReadableLibraryOwnerIds: vi.fn(() => ['user-1']),
  parseLibraryScope: vi.fn(() => 'athlete')
}))

vi.mock('../../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn()
}))

const endpoints = [
  [
    'planned workout',
    () => import('../../../../../../server/api/workouts/planned/[id]/adjust.post'),
    vi.mocked(enqueuePlannedWorkoutStructureAdjustment)
  ],
  [
    'library template',
    () => import('../../../../../../server/api/library/workouts/[id]/adjust.post'),
    vi.mocked(dispatchTask)
  ]
] as const

const invalid = [-30, 0, 1.5, 100000]

describe.each(endpoints)('%s adjust endpoint duration validation', (_name, load, queue) => {
  const call = async (body: Record<string, unknown>) => {
    const handler = (await load()).default as any
    return handler({ params: { id: 'workout-1' }, body })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(enqueuePlannedWorkoutStructureAdjustment).mockResolvedValue({
      status: 'queued',
      runId: 'run-1'
    } as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' } as any)
  })

  it.each(invalid)('rejects durationMinutes %s with 400 and queues nothing', async (value) => {
    await expect(call({ durationMinutes: value })).rejects.toMatchObject({ statusCode: 400 })
    expect(queue).not.toHaveBeenCalled()
  })

  it.each([{ durationMinutes: 1440 }, { durationMinutes: 60 }, { feedback: 'easier' }])(
    'queues %o',
    async (body) => {
      await expect(call(body)).resolves.toMatchObject({ success: true, jobId: 'run-1' })
      expect(queue).toHaveBeenCalledTimes(1)
    }
  )
})

describe('adjust_planned_workout tool duration validation', () => {
  const schema = planningTools('user-1', 'UTC', {} as any).adjust_planned_workout.inputSchema as any
  const input = { workout_id: 'workout-1', instructions: 'easier' }

  it.each(invalid)('rejects duration_minutes %s', (value) => {
    expect(schema.safeParse({ ...input, duration_minutes: value }).success).toBe(false)
  })

  it.each([1, 1440, undefined])('accepts duration_minutes %s', (value) => {
    expect(schema.safeParse({ ...input, duration_minutes: value }).success).toBe(true)
  })
})

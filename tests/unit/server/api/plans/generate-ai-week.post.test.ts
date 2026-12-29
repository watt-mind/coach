import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    trainingBlock: { findFirst: vi.fn() },
    trainingWeek: { findFirst: vi.fn() },
    plannedWorkout: { findMany: vi.fn(async () => [{ id: 'independent' }]) }
  }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { assertOwned: vi.fn() }
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'job-1' }))
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (error: object) => Object.assign(new Error(), error))

const generate = async (status: string, body: object) => {
  vi.mocked(prisma.trainingBlock.findFirst).mockResolvedValue({
    id: 'block-1',
    plan: { id: 'plan-1', status, isTemplate: false }
  } as any)
  vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue({
    id: 'week-1',
    startDate: new Date('2026-03-16'),
    endDate: new Date('2026-03-22')
  } as any)
  const handler = (await import('../../../../../server/api/plans/generate-ai-week.post'))
    .default as any
  return handler({ body: { blockId: 'block-1', weekId: 'week-1', ...body } })
}

describe('POST /api/plans/generate-ai-week', () => {
  beforeEach(() => vi.clearAllMocks())

  it('starts nothing for a preview of a plan that is no longer a draft', async () => {
    await expect(generate('ACTIVE', { preview: true })).rejects.toMatchObject({ statusCode: 409 })
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each([
    ['DRAFT', { preview: true }, true],
    ['DRAFT', {}, true],
    ['ACTIVE', {}, false]
  ])('generates a week of a plan that is %s with %o', async (status, body, preview) => {
    await expect(generate(status, body)).resolves.toMatchObject({ jobId: 'job-1' })
    expect(vi.mocked(dispatchTask).mock.calls[0]![1]).toMatchObject({ preview })
  })

  it('marks the job with its days, so that the chat sees it running', async () => {
    await generate('ACTIVE', {})
    expect(vi.mocked(dispatchTask).mock.calls[0]![2]!.tags).toEqual([
      'user:user-1',
      'days:2026-03-16..2026-03-22'
    ])
    await generate('DRAFT', {})
    expect(vi.mocked(dispatchTask).mock.calls[1]![2]!.tags).toContain('week-preview')
  })

  it.each([
    ['generated sessions without a plan when nothing was chosen', undefined, ['independent']],
    ['only what the athlete chose', [], []]
  ])('keeps %s', async (_name, anchorWorkoutIds, kept) => {
    await generate('ACTIVE', { anchorWorkoutIds })
    expect(vi.mocked(dispatchTask).mock.calls[0]![1]).toMatchObject({ anchorWorkoutIds: kept })
  })
})

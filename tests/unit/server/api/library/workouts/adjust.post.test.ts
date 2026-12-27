import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getServerSessionMock, findFirstMock, dispatchTaskMock, publishStartedMock } = vi.hoisted(
  () => ({
    getServerSessionMock: vi.fn(),
    findFirstMock: vi.fn(),
    dispatchTaskMock: vi.fn(),
    publishStartedMock: vi.fn()
  })
)

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'tmpl-1')
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    workoutTemplate: { findFirst: findFirstMock }
  }
}))
vi.mock('../../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: dispatchTaskMock
}))
vi.mock('../../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: publishStartedMock
}))

describe('POST /api/library/workouts/[id]/adjust run tags and started event', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({
      user: { id: 'athlete-1', originalUserId: 'coach-1', isCoaching: true }
    })
    findFirstMock.mockResolvedValue({ id: 'tmpl-1', userId: 'coach-1' })
    dispatchTaskMock.mockResolvedValue({ id: 'run-123' })
  })

  it('tags the active session user and publishes the started event', async () => {
    const { default: handler } =
      await import('../../../../../../server/api/library/workouts/[id]/adjust.post')

    const result = await handler({ body: { durationMinutes: 60 } } as any)

    expect(result).toEqual({ success: true, jobId: 'run-123' })
    const [, , options] = dispatchTaskMock.mock.calls[0]!
    expect(options.tags).toContain('user:athlete-1')
    expect(options.tags).toContain('template-owner:coach-1')
    expect(options.tags).not.toContain('user:coach-1')
    expect(publishStartedMock).toHaveBeenCalledWith(
      'athlete-1',
      'adjust-structured-workout',
      { id: 'run-123' },
      { tags: options.tags }
    )
  })
})

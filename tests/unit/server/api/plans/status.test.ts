import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getTaskRun, getTaskStatus } from '../../../../../server/utils/task-dispatcher'

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/task-dispatcher')>()),
  getTaskRun: vi.fn(),
  getTaskStatus: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getQuery', () => ({ jobId: 'job-1' }))
vi.stubGlobal('createError', (error: object) => Object.assign(new Error(), error))

beforeEach(() => vi.clearAllMocks())

describe('GET /api/plans/status', () => {
  it.each([
    ['EXECUTING', { status: 'EXECUTING', completed: false, failed: false }],
    ['COMPLETED', { status: 'COMPLETED', completed: true, failed: false }],
    ['FAILED', { status: 'FAILED', completed: true, failed: true }],
    ['CRASHED', { status: 'CRASHED', completed: true, failed: true }],
    ['EXPIRED', { status: 'FAILED', completed: true, failed: true }]
  ])('reports a run that is %s', async (status, expected) => {
    vi.mocked(getTaskRun).mockResolvedValue({ status, tags: ['user:user-1'] } as any)
    const handler = (await import('../../../../../server/api/plans/status.get')).default as any
    await expect(handler({})).resolves.toMatchObject(expected)
  })

  it('reports a run that ended without a result as failed', async () => {
    const output = { success: false, reason: 'QUOTA_EXCEEDED' }
    vi.mocked(getTaskRun).mockResolvedValue({
      status: 'COMPLETED',
      tags: ['user:user-1'],
      output
    } as any)
    const handler = (await import('../../../../../server/api/plans/status.get')).default as any
    await expect(handler({})).resolves.toMatchObject({ completed: true, failed: true, output })
  })
})

describe('GET /api/workouts/generate-status', () => {
  const output = { success: true, plannedWorkoutId: 'planned-1' }
  it.each([
    [
      { isRunning: true, status: 'QUEUED' },
      { isRunning: true, status: 'running' }
    ],
    [
      { isRunning: false, status: 'COMPLETED', output },
      { isRunning: false, status: 'completed', plannedWorkoutId: 'planned-1' }
    ],
    [
      { isRunning: false, status: 'COMPLETED', output: { success: false } },
      { isRunning: false, status: 'failed' }
    ],
    [
      { isRunning: false, status: 'EXPIRED' },
      { isRunning: false, status: 'failed' }
    ],
    [
      { isRunning: false, status: 'UNKNOWN' },
      { isRunning: false, status: 'unknown' }
    ]
  ])('answers %o with %o', async (run, expected) => {
    vi.mocked(getTaskStatus).mockResolvedValue(run as any)
    const handler = (await import('../../../../../server/api/workouts/generate-status.get'))
      .default as any
    await expect(handler({})).resolves.toMatchObject(expected)
  })
})

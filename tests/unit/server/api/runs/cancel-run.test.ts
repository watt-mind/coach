import { beforeAll, describe, expect, it, vi } from 'vitest'

import { publishTaskRunUpdateEvent } from '../../../../../server/utils/task-run-events'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: { failUnfinished: vi.fn().mockResolvedValue({ count: 0 }) }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  getTaskRun: async () => ({
    id: 'redis:1',
    taskIdentifier: 'generate-athlete-profile',
    startedAt: '2026-12-25T10:00:00.000Z',
    tags: ['user:user-1', 'report:report-1']
  }),
  cancelTaskRun: async () => ({ canceled: true })
}))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunUpdateEvent: vi.fn(async () => {})
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { report: { updateMany: vi.fn() } }
}))

describe('canceling a queued run', () => {
  let handler: any

  beforeAll(async () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('getRouterParam', () => 'redis:1')
    handler = (await import('../../../../../server/api/runs/[id].delete')).default
  })

  it('announces the cancellation and ends the report that waited for it', async () => {
    await expect(handler({})).resolves.toEqual({ success: true })

    expect(publishTaskRunUpdateEvent).toHaveBeenCalledWith(
      'user-1',
      'generate-athlete-profile',
      'redis:1',
      expect.objectContaining({ status: 'CANCELED', finishedAt: expect.any(String) })
    )
    expect(prisma.report.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'report-1',
        userId: 'user-1',
        status: { in: ['PENDING', 'QUEUED', 'PROCESSING'] }
      },
      data: { status: 'FAILED' }
    })
  })
})

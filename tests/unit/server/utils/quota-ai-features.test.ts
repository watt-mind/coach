import { expect, it, vi } from 'vitest'

import { hasRetriedRunUsage } from '../../../../server/utils/quotas/run-usage'

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn(async () => ({ id: 'usage-1' })) }))
vi.mock('../../../../server/utils/db', () => ({ prisma: { llmUsage: { findFirst } } }))

it('finds the unit of a run under any of its operations (CW-1246)', async () => {
  await hasRetriedRunUsage({
    userId: 'u1',
    entityId: 'run-1',
    operation: ['a', 'b'],
    requestedAt: '2026-12-24T00:00:00Z',
    attemptNumber: 2
  })

  expect(findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ operation: { in: ['a', 'b'] } })
    })
  )
})

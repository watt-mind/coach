import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getById, update } = vi.hoisted(() => ({ getById: vi.fn(), update: vi.fn() }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'week-1')
vi.stubGlobal('readBody', async (event: any) => event.body)

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../../server/utils/repositories/trainingWeekRepository', () => ({
  trainingWeekRepository: { getById, update }
}))

describe('PATCH /api/plans/weeks/:id (CW-1196)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getById.mockResolvedValue({
      volumeTargetMinutes: 300,
      tssTarget: 250,
      block: { plan: { userId: 'user-1' } }
    })
  })

  it.each([
    [{ volumeTargetMinutes: 600 }, { volumeTargetMinutes: 600, tssTarget: 500 }],
    [{ tssTarget: 200 }, { tssTarget: 200 }],
    [
      { volumeTargetMinutes: 600, tssTarget: 300 },
      { volumeTargetMinutes: 600, tssTarget: 300 }
    ]
  ])('saves %j as %j', async (body, saved) => {
    const { default: handler } = await import('../../../../../../server/api/plans/weeks/[id].patch')
    await handler({ body } as any)
    expect(update).toHaveBeenCalledWith('week-1', saved)
  })
})

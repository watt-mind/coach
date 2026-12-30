import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  getServerSessionMock,
  workoutFindFirst,
  workoutUpdate,
  shareTokenFindFirst,
  shareTokenCreate,
  shareTokenDeleteMany
} = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  workoutFindFirst: vi.fn(),
  workoutUpdate: vi.fn(),
  shareTokenFindFirst: vi.fn(),
  shareTokenCreate: vi.fn(),
  shareTokenDeleteMany: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => 'workout-1')
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message), { statusCode: err.statusCode })
)
vi.stubGlobal('prisma', {
  workout: {
    findFirst: workoutFindFirst,
    update: workoutUpdate
  },
  shareToken: {
    findFirst: shareTokenFindFirst,
    create: shareTokenCreate,
    deleteMany: shareTokenDeleteMany
  }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { updateMany: workoutUpdate },
    shareToken: { deleteMany: shareTokenDeleteMany },
    $transaction: (writes: Promise<unknown>[]) => Promise.all(writes)
  }
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

describe('POST /api/workouts/[id]/share ShareToken rows', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'user-1' } })
    workoutFindFirst.mockResolvedValue({ id: 'workout-1', userId: 'user-1', shareToken: null })
    workoutUpdate.mockResolvedValue({ id: 'workout-1', shareToken: null })
    shareTokenDeleteMany.mockResolvedValue({ count: 1 })
  })

  it('reuses an active ShareToken row on generate', async () => {
    shareTokenFindFirst.mockResolvedValue({ token: 'existing-token' })

    const { default: handler } = await import('../../../../../server/api/workouts/[id]/share.post')
    const result = await handler({ body: { action: 'generate' } } as any)

    expect(result).toEqual({ token: 'existing-token' })
    expect(shareTokenCreate).not.toHaveBeenCalled()
    expect(workoutUpdate).not.toHaveBeenCalled()
  })

  it('creates a ShareToken row when none is active on generate', async () => {
    shareTokenFindFirst.mockResolvedValue(null)
    shareTokenCreate.mockResolvedValue({ token: 'new-share-token' })

    const { default: handler } = await import('../../../../../server/api/workouts/[id]/share.post')
    const result = await handler({ body: { action: 'generate' } } as any)

    expect(result).toEqual({ token: 'new-share-token' })
    expect(shareTokenCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        resourceType: 'WORKOUT',
        resourceId: 'workout-1',
        accessMode: 'PREVIEW',
        expiresAt: expect.any(Date)
      })
    })
  })

  it('deletes ShareToken rows and clears legacy shareToken on revoke', async () => {
    const { default: handler } = await import('../../../../../server/api/workouts/[id]/share.post')
    const result = await handler({ body: { action: 'revoke' } } as any)

    expect(result).toEqual({ success: true })
    expect(shareTokenDeleteMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        resourceType: 'WORKOUT',
        resourceId: 'workout-1'
      }
    })
    expect(workoutUpdate).toHaveBeenCalledWith({
      where: { id: 'workout-1', userId: 'user-1', shareToken: { not: null } },
      data: { shareToken: null }
    })
  })

  it.each(['isCoaching', 'isImpersonating'])('leaves links to the athlete: %s', async (flag) => {
    getServerSessionMock.mockResolvedValue({ user: { id: 'user-1', [flag]: true } })
    const { default: handler } = await import('../../../../../server/api/workouts/[id]/share.post')

    await expect(handler({ body: { action: 'generate' } } as any)).rejects.toMatchObject({
      statusCode: 403
    })
    expect(shareTokenCreate).not.toHaveBeenCalled()
  })
})

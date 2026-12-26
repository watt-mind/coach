import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { getServerSessionMock, prismaMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn()
    },
    systemMessage: {
      findFirst: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: getServerSessionMock
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

describe('POST /api/system-messages/share-reward/claim', () => {
  let handler: (event: any) => Promise<any>

  beforeAll(async () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('readBody', async (event: any) => event.body)
    vi.stubGlobal('createError', (err: any) => {
      const error: any = new Error(err.statusMessage || err.message || 'Error')
      error.statusCode = err.statusCode
      error.statusMessage = err.statusMessage
      return error
    })
    handler = (await import('../../../../../server/api/system-messages/share-reward/claim.post'))
      .default as any
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'user-1', isCoaching: false } })
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      subscriptionTier: 'FREE',
      trialEndsAt: null,
      shareRewardClaimedAt: null,
      createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    })
    prismaMock.systemMessage.findFirst.mockResolvedValue({
      id: 'msg-1',
      type: 'SHARE',
      isActive: true,
      expiresAt: null,
      minUserAgeDays: 3
    })
    prismaMock.user.updateMany.mockResolvedValue({ count: 1 })
  })

  it('rejects claims when no active share campaign matches', async () => {
    prismaMock.systemMessage.findFirst.mockResolvedValue(null)

    await expect(handler({ body: { messageId: 'expired-msg' } })).rejects.toMatchObject({
      statusCode: 404
    })
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled()
  })

  it('rejects claims when account age is below minUserAgeDays', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      subscriptionTier: 'FREE',
      trialEndsAt: null,
      shareRewardClaimedAt: null,
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000)
    })
    prismaMock.systemMessage.findFirst.mockResolvedValue({
      id: 'msg-1',
      type: 'SHARE',
      isActive: true,
      expiresAt: null,
      minUserAgeDays: 7
    })

    await expect(handler({ body: { messageId: 'msg-1' } })).rejects.toMatchObject({
      statusCode: 403
    })
  })

  it('rejects claims while acting as an athlete', async () => {
    getServerSessionMock.mockResolvedValue({
      user: { id: 'athlete-1', isCoaching: true, originalUserId: 'coach-1' }
    })

    await expect(handler({ body: { messageId: 'msg-1' } })).rejects.toMatchObject({
      statusCode: 403
    })
  })

  it('uses atomic conditional update and rejects concurrent duplicate claims with 409', async () => {
    prismaMock.user.updateMany.mockResolvedValueOnce({ count: 0 })

    await expect(handler({ body: { messageId: 'msg-1' } })).rejects.toMatchObject({
      statusCode: 409
    })
  })

  it('grants trial days for an eligible free account on an active campaign', async () => {
    const res = await handler({ body: { messageId: 'msg-1' } })

    expect(res.daysGranted).toBe(3)
    expect(res.alreadyClaimed).toBe(false)
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'user-1',
          subscriptionTier: 'FREE',
          shareRewardClaimedAt: null
        }
      })
    )
  })
})

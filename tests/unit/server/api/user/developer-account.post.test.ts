import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
const readBody = vi.fn()
vi.stubGlobal('readBody', readBody)

const requireAuth = vi.fn()
const updateMany = vi.fn()
const deleteMany = vi.fn()
const findFirst = vi.fn()
const accountUpdateMany = vi.fn()
const revokeStravaAuthorization = vi.fn()

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth }))
vi.mock('../../../../../server/utils/strava', () => ({ revokeStravaAuthorization }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findFirst },
    $transaction: (run: any) =>
      run({
        user: { updateMany },
        integration: { deleteMany },
        account: { updateMany: accountUpdateMany }
      })
  }
}))

const { default: handler } = await import('../../../../../server/api/user/developer-account.post')

const accepted = {
  termsVersion: '1.0',
  privacyPolicyVersion: '1.0',
  statementVersion: '1.0',
  termsAccepted: true,
  testDataOnly: true
}

describe('POST /api/user/developer-account', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireAuth.mockResolvedValue({ id: 'user-1' })
    updateMany.mockResolvedValue({ count: 1 })
    findFirst.mockResolvedValue({ integrations: [] })
  })

  it.each([
    { testDataOnly: false },
    { termsAccepted: false },
    { statementVersion: '0.9' },
    { termsVersion: '0.9' }
  ])('refuses an incomplete statement %o', async (change) => {
    readBody.mockResolvedValue({ ...accepted, ...change })
    await expect(handler({ context: {} } as any)).rejects.toMatchObject({ statusCode: 400 })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('records the statement and never a health consent', async () => {
    readBody.mockResolvedValue(accepted)
    await expect(handler({ context: {} } as any)).resolves.toEqual({ success: true })

    const { where, data } = updateMany.mock.calls[0]![0]
    expect(where).toMatchObject({
      id: 'user-1',
      termsAcceptedAt: null,
      healthConsentAcceptedAt: null,
      workouts: { none: {} },
      wellness: { none: {} }
    })
    expect(data).toMatchObject({
      termsAcceptedAt: expect.any(Date),
      developerStatementAcceptedAt: expect.any(Date),
      developerStatementVersion: '1.0'
    })
    expect(data).not.toHaveProperty('healthConsentAcceptedAt')
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    expect(accountUpdateMany.mock.calls[0]![0].data).toMatchObject({ access_token: null })
  })

  it('leaves an account that is already set up as it is', async () => {
    findFirst.mockResolvedValue(null)
    readBody.mockResolvedValue(accepted)
    await expect(handler({ context: {} } as any)).rejects.toMatchObject({ statusCode: 409 })
    expect(deleteMany).not.toHaveBeenCalled()
  })

  it('keeps everything when Strava could not confirm the disconnect', async () => {
    findFirst.mockResolvedValue({ integrations: [{ id: 'i-1' }] })
    revokeStravaAuthorization.mockResolvedValue(false)
    readBody.mockResolvedValue(accepted)
    await expect(handler({ context: {} } as any)).rejects.toMatchObject({ statusCode: 502 })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('is closed while acting as somebody else', async () => {
    readBody.mockResolvedValue(accepted)
    await expect(
      handler({ context: { session: { user: { isImpersonating: true } } } } as any)
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(updateMany).not.toHaveBeenCalled()
  })
})

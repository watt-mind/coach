import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
const readBody = vi.fn()
vi.stubGlobal('readBody', readBody)

const requireAuth = vi.fn()
const updateMany = vi.fn()
const deleteMany = vi.fn()

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: (run: any) => run({ user: { updateMany }, integration: { deleteMany } })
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
    expect(where).toEqual({ id: 'user-1', termsAcceptedAt: null, healthConsentAcceptedAt: null })
    expect(data).toMatchObject({
      termsAcceptedAt: expect.any(Date),
      developerStatementAcceptedAt: expect.any(Date),
      developerStatementVersion: '1.0'
    })
    expect(data).not.toHaveProperty('healthConsentAcceptedAt')
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
  })

  it('leaves an account that is already set up as it is', async () => {
    updateMany.mockResolvedValue({ count: 0 })
    readBody.mockResolvedValue(accepted)
    await expect(handler({ context: {} } as any)).rejects.toMatchObject({ statusCode: 409 })
    expect(deleteMany).not.toHaveBeenCalled()
  })

  it('is closed while acting as somebody else', async () => {
    readBody.mockResolvedValue(accepted)
    await expect(
      handler({ context: { session: { user: { isImpersonating: true } } } } as any)
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(updateMany).not.toHaveBeenCalled()
  })
})

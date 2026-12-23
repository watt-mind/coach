import { beforeEach, describe, expect, it, vi } from 'vitest'

const findUnique = vi.fn()
const userUpdate = vi.fn()
const sessionDeleteMany = vi.fn()
const oAuthTokenDeleteMany = vi.fn()
const oAuthAuthCodeDeleteMany = vi.fn()
const apiKeyDeleteMany = vi.fn()
const logAction = vi.fn()
const sendToUser = vi.fn()
const transaction = vi.fn()

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    $transaction: (...args: unknown[]) => transaction(...args),
    user: {
      findUnique: (...args: unknown[]) => findUnique(...args),
      update: (...args: unknown[]) => userUpdate(...args)
    },
    session: {
      deleteMany: (...args: unknown[]) => sessionDeleteMany(...args)
    },
    oAuthToken: {
      deleteMany: (...args: unknown[]) => oAuthTokenDeleteMany(...args)
    },
    oAuthAuthCode: {
      deleteMany: (...args: unknown[]) => oAuthAuthCodeDeleteMany(...args)
    },
    apiKey: {
      deleteMany: (...args: unknown[]) => apiKeyDeleteMany(...args)
    }
  }
}))

vi.mock('../../../../server/utils/audit', () => ({
  logAction: (...args: unknown[]) => logAction(...args)
}))

vi.mock('../../../../server/utils/ws-state', () => ({
  ACCOUNT_DEACTIVATED_EVENT: 'account_deactivated',
  sendToUser: (...args: unknown[]) => sendToUser(...args)
}))

vi.mock('h3', () => ({
  createError: (err: { statusCode: number; statusMessage: string }) => {
    const error = new Error(err.statusMessage)
    ;(error as any).statusCode = err.statusCode
    return error
  }
}))

describe('deactivateAccount credential revocation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      deactivatedAt: null
    })
    userUpdate.mockResolvedValue({})
    sessionDeleteMany.mockResolvedValue({ count: 1 })
    oAuthTokenDeleteMany.mockResolvedValue({ count: 2 })
    oAuthAuthCodeDeleteMany.mockResolvedValue({ count: 1 })
    apiKeyDeleteMany.mockResolvedValue({ count: 1 })
    logAction.mockResolvedValue(undefined)
    transaction.mockImplementation((operations: Promise<unknown>[]) => Promise.all(operations))
  })

  it('revokes sessions, OAuth tokens/auth codes, and API keys on deactivation', async () => {
    const { deactivateAccount } =
      await import('../../../../server/utils/services/accountDeactivationService')

    const result = await deactivateAccount({
      userId: 'user-1',
      actor: { id: 'admin-1', email: 'admin@example.com' },
      reason: 'Abuse'
    })

    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        deactivatedAt: expect.any(Date),
        deactivationReason: 'Abuse'
      }
    })
    expect(sessionDeleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    expect(oAuthTokenDeleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    expect(oAuthAuthCodeDeleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    expect(apiKeyDeleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    expect(result).toMatchObject({
      success: true,
      message: 'Account deactivated'
    })
  })

  it('announces the deactivation, and succeeds when that fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sendToUser.mockRejectedValue(new Error('bus down'))
    const { deactivateAccount } =
      await import('../../../../server/utils/services/accountDeactivationService')

    const result = await deactivateAccount({ userId: 'user-1', actor: { id: 'admin-1' } })

    expect(sendToUser).toHaveBeenCalledWith('user-1', { type: 'account_deactivated' })
    expect(logAction).toHaveBeenCalled()
    expect(result).toMatchObject({ success: true, message: 'Account deactivated' })
  })

  const deleteMocks = [
    ['sessions', sessionDeleteMany],
    ['OAuth tokens', oAuthTokenDeleteMany],
    ['auth codes', oAuthAuthCodeDeleteMany],
    ['API keys', apiKeyDeleteMany]
  ] as const
  const load = () => import('../../../../server/utils/services/accountDeactivationService')
  const options = { userId: 'user-1', actor: { id: 'admin-1' } }

  it.each(deleteMocks)('fails as a whole when deleting %s fails', async (_name, deleteMany) => {
    deleteMany.mockRejectedValue(new Error('db down'))
    const { deactivateAccount } = await load()

    await expect(deactivateAccount(options)).rejects.toThrow('db down')
    // The account update shares one transaction with every deletion.
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(transaction.mock.calls[0]![0]).toHaveLength(5)
    expect(logAction).not.toHaveBeenCalled()
  })

  it('revokes leftover credentials when already deactivated', async () => {
    const deactivatedAt = new Date('2026-07-01T00:00:00.000Z')
    findUnique.mockResolvedValue({ id: 'user-1', email: 'user@example.com', deactivatedAt })
    const { deactivateAccount } = await load()

    expect(await deactivateAccount(options)).toMatchObject({
      success: true,
      alreadyDeactivated: true,
      deactivatedAt
    })
    expect(userUpdate).not.toHaveBeenCalled()
    for (const [, deleteMany] of deleteMocks) {
      expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    }
  })

  it('revokes leftover credentials together with the reactivation', async () => {
    findUnique.mockResolvedValue({ id: 'user-1', deactivatedAt: new Date() })
    const { reactivateAccount } = await load()

    expect(await reactivateAccount(options)).toMatchObject({ message: 'Account reactivated' })
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(transaction.mock.calls[0]![0]).toHaveLength(5)
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { deactivatedAt: null, deactivationReason: null }
    })
    for (const [, deleteMany] of deleteMocks) {
      expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    }
  })

  it('keeps the credentials of an account that is already active', async () => {
    const { reactivateAccount } = await load()

    expect(await reactivateAccount(options)).toMatchObject({ alreadyActive: true })
    expect(transaction).not.toHaveBeenCalled()
  })
})

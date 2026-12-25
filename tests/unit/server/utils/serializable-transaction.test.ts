import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { runSerializable } from '../../../../server/utils/serializable-transaction'

vi.mock('../../../../server/utils/db', () => ({ prisma: { $transaction: vi.fn() } }))

const transaction = vi.mocked(prisma.$transaction)
const conflict = { code: 'P2034' }

describe('runSerializable', () => {
  beforeEach(() => {
    transaction.mockReset()
  })

  it.each([
    ['a query', conflict],
    ['the commit', { cause: { originalCode: '40001' } }],
    [
      'a raw query',
      { code: 'P2010', meta: { driverAdapterError: { cause: { originalCode: '40001' } } } }
    ]
  ])('runs again after a conflict in %s', async (_, error) => {
    transaction.mockRejectedValueOnce(error).mockResolvedValueOnce('linked')

    await expect(runSerializable(async () => 'linked')).resolves.toBe('linked')
  })

  it('gives up after three conflicts', async () => {
    transaction.mockImplementation(async () => {
      throw conflict
    })

    await expect(runSerializable(async () => null)).rejects.toBe(conflict)
    expect(transaction).toHaveBeenCalledTimes(3)
  })

  it('passes other errors on at once', async () => {
    const missing = { statusCode: 404 }
    transaction.mockImplementation(async () => {
      throw missing
    })

    await expect(runSerializable(async () => null)).rejects.toBe(missing)
    expect(transaction).toHaveBeenCalledTimes(1)
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../server/utils/db'
import { runSerializable } from '../../../../server/utils/serializable-transaction'

vi.mock('../../../../server/utils/db', () => ({ prisma: { $transaction: vi.fn() } }))

const conflict = Object.assign(new Error('write conflict'), { code: 'P2034' })

describe('runSerializable', () => {
  beforeEach(() => vi.mocked(prisma.$transaction).mockReset())

  it('runs again after a conflict with an overlapping request', async () => {
    vi.mocked(prisma.$transaction).mockRejectedValueOnce(conflict).mockResolvedValueOnce('linked')

    await expect(runSerializable(async () => 'linked')).resolves.toBe('linked')
  })

  it('gives up after three conflicts and at once on other errors', async () => {
    vi.mocked(prisma.$transaction).mockRejectedValue(conflict)
    await expect(runSerializable(async () => null)).rejects.toBe(conflict)
    expect(prisma.$transaction).toHaveBeenCalledTimes(3)

    vi.mocked(prisma.$transaction).mockReset().mockRejectedValue(new Error('not found'))
    await expect(runSerializable(async () => null)).rejects.toThrow('not found')
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
  })
})

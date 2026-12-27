import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchIntervalsAthlete } from '../../../../server/utils/intervals'
import { startImportAfterConnect } from '../../../../server/utils/deferred-provider-ingest'

const prisma = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  integration: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() }
}))

vi.stubGlobal('prisma', prisma)
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { email: 'athlete@example.com' } })
}))
vi.mock('../../../../server/utils/intervals', () => ({ fetchIntervalsAthlete: vi.fn() }))
vi.mock('../../../../server/utils/deferred-provider-ingest', () => ({
  startImportAfterConnect: vi.fn()
}))

const connect = async () =>
  (await import('../../../../server/api/integrations/intervals.post')).default({
    body: { apiKey: 'key', athleteId: 'i42' }
  } as any)

const conflict = Object.assign(new Error('Unique constraint failed on the fields'), {
  code: 'P2002',
  meta: {
    driverAdapterError: {
      cause: { constraint: { index: 'Integration_provider_externalUserId_key' } }
    }
  }
})

describe('POST /api/integrations/intervals', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(fetchIntervalsAthlete).mockResolvedValue({ id: 'i42', name: 'A' } as any)
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' })
    prisma.integration.findFirst.mockResolvedValue(null)
    prisma.integration.create.mockResolvedValue({})
  })

  it('answers 409 when the account is connected to another user', async () => {
    prisma.integration.create.mockRejectedValue(conflict)

    await expect(connect()).rejects.toMatchObject({
      statusCode: 409,
      message:
        'This Intervals.icu account is connected to another Coach Watts account. Disconnect it there or contact support.'
    })
  })

  it('lets a user reconnect their own account', async () => {
    prisma.integration.findFirst.mockResolvedValue({ id: 'integration-1' })
    prisma.integration.update.mockResolvedValue({})

    await expect(connect()).resolves.toMatchObject({ success: true })
    expect(prisma.integration.update).toHaveBeenCalled()
  })

  it('starts the first import itself', async () => {
    await expect(connect()).resolves.toMatchObject({ success: true })
    expect(startImportAfterConnect).toHaveBeenCalledWith('user-1', 'intervals')
  })

  it('keeps other database errors to itself', async () => {
    prisma.integration.create.mockRejectedValue(new Error('Invalid `prisma.integration.create()`'))

    await expect(connect()).rejects.toMatchObject({
      statusCode: 400,
      message: 'Failed to connect to Intervals.icu.'
    })
  })
})

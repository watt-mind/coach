import { beforeEach, describe, expect, it, vi } from 'vitest'

const { integration, prisma } = vi.hoisted(() => {
  const integration = { findUnique: vi.fn(), update: vi.fn() }
  // The locked row holds what `findUnique` is set to return
  const $queryRaw = async () => [await integration.findUnique()].filter(Boolean)
  const $transaction = (run: any) => run({ $queryRaw, integration })
  return { integration, prisma: { integration, $transaction } }
})
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user })
}))
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)

const user: Record<string, unknown> = { id: 'user-1' }
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const save = async (settings: unknown) => {
  const { default: handler } = await import('../../../../../server/api/integrations/update.post')
  await (handler as any)({ body: { provider: 'intervals', settings } })
  return integration.update.mock.lastCall![0].data.settings
}
const history = { historySyncStart: '2025-01-01T00:00:00.000Z', historySyncTries: 2 }

describe('POST /api/integrations/update', () => {
  beforeEach(() => vi.clearAllMocks())

  it('leaves the settings to the athlete while a coach acts as them', async () => {
    user.isCoaching = true
    await expect(save({ exportNutrition: true })).rejects.toMatchObject({ statusCode: 403 })
    expect(integration.update).not.toHaveBeenCalled()
    delete user.isCoaching
  })

  it('keeps the pending history that the client does not send', async () => {
    integration.findUnique.mockResolvedValue({ settings: history })
    expect(await save({ readinessScale: 'TEN' })).toEqual({ readinessScale: 'TEN', ...history })
  })

  it('keeps when the service was connected, whatever an old copy says', async () => {
    const connectedAt = '2026-12-01T00:00:00.000Z'
    integration.findUnique.mockResolvedValue({ settings: { connectedAt } })
    expect(await save({ connectedAt: '2025-01-01T00:00:00.000Z' })).toEqual({ connectedAt })
    expect(await save({ readinessScale: 'TEN' })).toEqual({ readinessScale: 'TEN', connectedAt })
  })

  it('reads the kept keys inside the transaction that writes them', async () => {
    integration.findUnique.mockResolvedValue({ settings: history })
    const transaction = vi.spyOn(prisma, '$transaction')
    await save({ readinessScale: 'TEN' })
    expect(transaction).toHaveBeenCalledOnce()
  })

  it('does not bring a finished history import back from an old copy', async () => {
    integration.findUnique.mockResolvedValue({ settings: {} })
    expect(await save({ readinessScale: 'TEN', ...history })).toEqual({ readinessScale: 'TEN' })
  })
})

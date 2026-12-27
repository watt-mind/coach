import { beforeEach, describe, expect, it, vi } from 'vitest'

const { integration } = vi.hoisted(() => ({
  integration: { findUnique: vi.fn(), update: vi.fn() }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { integration } }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.stubGlobal('prisma', { integration })
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)

const save = async (settings: unknown) => {
  const { default: handler } = await import('../../../../../server/api/integrations/update.post')
  await (handler as any)({ body: { provider: 'intervals', settings } })
  return integration.update.mock.lastCall![0].data.settings
}
const history = { historySyncStart: '2025-01-01T00:00:00.000Z', historySyncTries: 2 }

describe('POST /api/integrations/update', () => {
  beforeEach(() => vi.clearAllMocks())

  it('keeps the pending history that the client does not send', async () => {
    integration.findUnique.mockResolvedValue({ settings: history })
    expect(await save({ readinessScale: 'TEN' })).toEqual({ readinessScale: 'TEN', ...history })
  })

  it('does not bring a finished history import back from an old copy', async () => {
    integration.findUnique.mockResolvedValue({ settings: {} })
    expect(await save({ readinessScale: 'TEN', ...history })).toEqual({ readinessScale: 'TEN' })
  })
})

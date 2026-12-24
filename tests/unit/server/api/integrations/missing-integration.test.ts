import { beforeEach, describe, expect, it, vi } from 'vitest'

const { prisma } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    integration: { findFirst: vi.fn(), findUnique: vi.fn(), delete: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { email: 'athlete@example.com' } })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (error: any) =>
  Object.assign(new Error(error.message || error.statusMessage), error)
)
vi.stubGlobal('prisma', prisma)

const routes = {
  'fitbit/disconnect': [
    404,
    () => import('../../../../../server/api/integrations/fitbit/disconnect.delete')
  ],
  'oura/disconnect': [
    404,
    () => import('../../../../../server/api/integrations/oura/disconnect.delete')
  ],
  'polar/disconnect': [
    404,
    () => import('../../../../../server/api/integrations/polar/disconnect.delete')
  ],
  'whoop/disconnect': [
    404,
    () => import('../../../../../server/api/integrations/whoop/disconnect.delete')
  ],
  'intervals/sync-profile': [
    400,
    () => import('../../../../../server/api/integrations/intervals/sync-profile.post')
  ]
} as const

describe('integration endpoints without a connected account (CW-690)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' })
    prisma.integration.findFirst.mockResolvedValue(null)
    prisma.integration.findUnique.mockResolvedValue(null)
  })

  it.each(Object.entries(routes))('%s answers %j', async (_route, [statusCode, load]) => {
    const handler = (await load()).default as any
    await expect(handler({})).rejects.toMatchObject({ statusCode })
    expect(prisma.integration.delete).not.toHaveBeenCalled()
  })

  it('keeps database failures a 500', async () => {
    prisma.integration.findFirst.mockRejectedValue(new Error('database detail'))
    const handler = (await routes['oura/disconnect'][1]()).default as any
    await expect(handler({})).rejects.toMatchObject({ statusCode: 500 })
  })
})

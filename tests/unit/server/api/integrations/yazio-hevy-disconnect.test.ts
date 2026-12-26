import { beforeEach, describe, expect, it, vi } from 'vitest'

const prisma = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  integration: { deleteMany: vi.fn() }
}))
const getServerSession = vi.hoisted(() => vi.fn())

vi.mock('../../../../../server/utils/session', () => ({ getServerSession }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('prisma', prisma)
  prisma.user.findUnique.mockResolvedValue({ id: 'user-1' })
  prisma.integration.deleteMany.mockResolvedValue({ count: 1 })
  getServerSession.mockResolvedValue({ user: { id: 'user-1', email: 'athlete@example.com' } })
})

describe.each([
  ['yazio', () => import('../../../../../server/api/integrations/yazio/disconnect.delete')],
  ['hevy', () => import('../../../../../server/api/integrations/hevy/disconnect.delete')]
])('DELETE /api/integrations/%s/disconnect', (provider, load) => {
  it('deletes the integration when connected', async () => {
    const { default: handler } = await load()
    await expect(handler({} as any)).resolves.toEqual({ success: true })
    expect(prisma.integration.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', provider }
    })
  })

  it('returns 403 while acting as an athlete', async () => {
    getServerSession.mockResolvedValue({
      user: { id: 'athlete-1', email: 'athlete@example.com', isCoaching: true }
    })
    const { default: handler } = await load()
    await expect(handler({} as any)).rejects.toMatchObject({ statusCode: 403 })
    expect(prisma.integration.deleteMany).not.toHaveBeenCalled()
  })

  it('returns 401 without a session', async () => {
    getServerSession.mockResolvedValue(null)
    const { default: handler } = await load()
    await expect(handler({} as any)).rejects.toMatchObject({ statusCode: 401 })
    expect(prisma.integration.deleteMany).not.toHaveBeenCalled()
  })
})

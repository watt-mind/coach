import { beforeEach, expect, it, vi } from 'vitest'

const prisma = {
  user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
  integration: { deleteMany: vi.fn() },
  account: { count: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() }
}
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { email: 'athlete@example.com' } })
}))

beforeEach(() => {
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('prisma', prisma)
  prisma.integration.deleteMany.mockClear()
  prisma.account.deleteMany.mockClear()
  prisma.account.updateMany.mockClear()
})

it.each([
  [0, 0],
  [1, 1]
])('with %i other sign-in methods, removes the link %i times', async (others, removed) => {
  prisma.account.count.mockResolvedValue(others)
  const { default: handler } =
    await import('../../../../../server/api/integrations/intervals/disconnect.delete')
  await handler({} as any)
  expect(prisma.integration.deleteMany).toHaveBeenCalled()
  expect(prisma.account.deleteMany).toHaveBeenCalledTimes(removed)
  if (others === 0) {
    expect(prisma.account.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', provider: 'intervals' },
      data: {
        access_token: null,
        refresh_token: null,
        expires_at: null,
        scope: null
      }
    })
  } else {
    expect(prisma.account.updateMany).not.toHaveBeenCalled()
  }
})

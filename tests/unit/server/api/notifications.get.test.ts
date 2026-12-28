import { expect, it, vi } from 'vitest'

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn().mockResolvedValue([]) }))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('getQuery', () => ({ page: '2' }))
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: { userNotification: { findMany, count: vi.fn().mockResolvedValue(0) } }
}))

it('orders notifications of the same moment the same way on every page', async () => {
  const handler = (await import('../../../../server/api/notifications/index.get')).default as any
  await handler({})

  expect(findMany.mock.calls[0]![0]).toMatchObject({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: 20
  })
})
